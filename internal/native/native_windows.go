//go:build windows

package native

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"nodeforge/internal/ico"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	comdlg32 = syscall.NewLazyDLL("comdlg32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	ole32    = syscall.NewLazyDLL("ole32.dll")
	ntdll    = syscall.NewLazyDLL("ntdll.dll")

	pEnumWindows       = user32.NewProc("EnumWindows")
	pEnumChildWindows  = user32.NewProc("EnumChildWindows")
	pGetWindowText     = user32.NewProc("GetWindowTextW")
	pGetClassName      = user32.NewProc("GetClassNameW")
	pIsWindow          = user32.NewProc("IsWindow")
	pIsWindowVisible   = user32.NewProc("IsWindowVisible")
	pShowWindow        = user32.NewProc("ShowWindow")
	pSetWindowPos      = user32.NewProc("SetWindowPos")
	pGetWindowRect     = user32.NewProc("GetWindowRect")
	pGetWindowLong     = user32.NewProc("GetWindowLongPtrW")
	pSetWindowLong     = user32.NewProc("SetWindowLongPtrW")
	pSetLayered        = user32.NewProc("SetLayeredWindowAttributes")
	pPostMessage       = user32.NewProc("PostMessageW")
	pSendMessage       = user32.NewProc("SendMessageW")
	pLoadImage         = user32.NewProc("LoadImageW")
	pSetWindowRgn      = user32.NewProc("SetWindowRgn")
	pMonitorFromWindow = user32.NewProc("MonitorFromWindow")
	pGetMonitorInfo    = user32.NewProc("GetMonitorInfoW")
	pGetSystemMetrics  = user32.NewProc("GetSystemMetrics")
	pSetDpiContext     = user32.NewProc("SetProcessDpiAwarenessContext")
	pMessageBox        = user32.NewProc("MessageBoxW")
	pSetForeground     = user32.NewProc("SetForegroundWindow")
	pOpenClipboard     = user32.NewProc("OpenClipboard")
	pCloseClipboard    = user32.NewProc("CloseClipboard")
	pEmptyClipboard    = user32.NewProc("EmptyClipboard")
	pGetClipboardData  = user32.NewProc("GetClipboardData")
	pSetClipboardData  = user32.NewProc("SetClipboardData")
	pGlobalAlloc       = kernel32.NewProc("GlobalAlloc")
	pGlobalFree        = kernel32.NewProc("GlobalFree")
	pGlobalLock        = kernel32.NewProc("GlobalLock")
	pGlobalUnlock      = kernel32.NewProc("GlobalUnlock")
	pGlobalSize        = kernel32.NewProc("GlobalSize")
	pMoveMemory        = kernel32.NewProc("RtlMoveMemory")
	pLogicalDrives     = kernel32.NewProc("GetLogicalDrives")
	pCreateRectRgn     = gdi32.NewProc("CreateRectRgn")
	pGetOpenFileName   = comdlg32.NewProc("GetOpenFileNameW")
	pGetSaveFileName   = comdlg32.NewProc("GetSaveFileNameW")
	pBrowseForFolder   = shell32.NewProc("SHBrowseForFolderW")
	pGetPathFromIDList = shell32.NewProc("SHGetPathFromIDListW")
	pShellExecute      = shell32.NewProc("ShellExecuteW")
	pCoInitializeEx    = ole32.NewProc("CoInitializeEx")
	pCoUninitialize    = ole32.NewProc("CoUninitialize")
	pCoTaskMemFree     = ole32.NewProc("CoTaskMemFree")
	pRtlGetVersion     = ntdll.NewProc("RtlGetVersion")
)

type rect struct{ L, T, R, B int32 }

type monitorInfo struct {
	Size    uint32
	Monitor rect
	Work    rect
	Flags   uint32
}

// Window controls the Edge application window that shows one NodeForge page.
type Window struct {
	mu                          sync.Mutex
	hwnd                        uintptr
	fullscreen, topmost, border bool
	saved                       rect
}

func utf16p(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(strings.ReplaceAll(s, "\x00", ""))
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("")
	}
	return p
}

// Init makes the process DPI aware so window coordinates are physical pixels.
func Init() {
	if pSetDpiContext.Find() == nil {
		v := -4 // per monitor aware v2
		pSetDpiContext.Call(uintptr(v))
	}
}

var find struct {
	sync.Mutex
	marker string
	hwnd   uintptr
	child  uintptr
}

var enumTop = syscall.NewCallback(func(h, _ uintptr) uintptr {
	var buf [512]uint16
	pGetWindowText.Call(h, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if vis, _, _ := pIsWindowVisible.Call(h); vis != 0 && strings.Contains(syscall.UTF16ToString(buf[:]), find.marker) {
		var cls [128]uint16
		pGetClassName.Call(h, uintptr(unsafe.Pointer(&cls[0])), uintptr(len(cls)))
		if strings.HasPrefix(syscall.UTF16ToString(cls[:]), "Chrome_WidgetWin") {
			find.hwnd = h
			return 0
		}
	}
	return 1
})

var enumChild = syscall.NewCallback(func(h, _ uintptr) uintptr {
	var cls [128]uint16
	pGetClassName.Call(h, uintptr(unsafe.Pointer(&cls[0])), uintptr(len(cls)))
	if syscall.UTF16ToString(cls[:]) == "Chrome_RenderWidgetHostHWND" {
		find.child = h
		return 0
	}
	return 1
})

// Find locates the browser window whose title contains marker.
func Find(marker string) (*Window, error) {
	find.Lock()
	defer find.Unlock()
	for i := 0; i < 40; i++ {
		find.marker, find.hwnd = marker, 0
		pEnumWindows.Call(enumTop, 0)
		if find.hwnd != 0 {
			return &Window{hwnd: find.hwnd, border: true}, nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	return nil, errors.New("application window not found")
}

func (w *Window) rect() rect {
	var r rect
	pGetWindowRect.Call(w.hwnd, uintptr(unsafe.Pointer(&r)))
	return r
}

// client returns the screen rectangle of the web page area.
func (w *Window) client(fallbackW, fallbackH int) rect {
	find.Lock()
	find.child = 0
	pEnumChildWindows.Call(w.hwnd, enumChild, 0)
	child := find.child
	find.Unlock()
	var r rect
	if child != 0 {
		pGetWindowRect.Call(child, uintptr(unsafe.Pointer(&r)))
		if r.R-r.L > 20 && r.B-r.T > 20 {
			return r
		}
	}
	// Estimate: symmetric side borders, title bar on top.
	o := w.rect()
	if fallbackW <= 0 || fallbackH <= 0 {
		return o
	}
	side := max(0, (o.R-o.L-int32(fallbackW))/2)
	top := max(0, o.B-o.T-int32(fallbackH)-side)
	return rect{o.L + side, o.T + top, o.R - side, o.B - side}
}

func (w *Window) pos(after int, x, y, cx, cy int32, flags uintptr) {
	pSetWindowPos.Call(w.hwnd, uintptr(after), uintptr(x), uintptr(y), uintptr(cx), uintptr(cy), flags)
}

const (
	swpNoSize, swpNoMove, swpNoZ, swpNoActivate, swpFrame = 0x1, 0x2, 0x4, 0x10, 0x20
)

func (w *Window) clip(on bool, fw, fh int) {
	if !on {
		pSetWindowRgn.Call(w.hwnd, 0, 1)
		return
	}
	o, c := w.rect(), w.client(fw, fh)
	rgn, _, _ := pCreateRectRgn.Call(uintptr(c.L-o.L), uintptr(c.T-o.T), uintptr(c.R-o.L), uintptr(c.B-o.T))
	pSetWindowRgn.Call(w.hwnd, rgn, 1) // the system owns the region afterwards
}

func (w *Window) monitor() monitorInfo {
	m, _, _ := pMonitorFromWindow.Call(w.hwnd, 2)
	mi := monitorInfo{}
	mi.Size = uint32(unsafe.Sizeof(mi))
	pGetMonitorInfo.Call(m, uintptr(unsafe.Pointer(&mi)))
	return mi
}

// Do runs one window command. W and H carry the page size in physical pixels.
func (w *Window) Do(c Command) (any, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if ok, _, _ := pIsWindow.Call(w.hwnd); ok == 0 {
		return nil, errors.New("the window no longer exists")
	}
	show := func(n uintptr) { pShowWindow.Call(w.hwnd, n) }
	switch c.Cmd {
	case "minimize":
		show(6)
	case "maximize":
		show(3)
	case "restore":
		show(9)
	case "show":
		show(5)
		pSetForeground.Call(w.hwnd)
	case "hide":
		show(0)
	case "close":
		pPostMessage.Call(w.hwnd, 0x10, 0, 0)
	case "topmost":
		w.topmost = c.On
		after := -2
		if c.On {
			after = -1
		}
		w.pos(after, 0, 0, 0, 0, swpNoSize|swpNoMove|swpNoActivate)
	case "opacity":
		v := min(1, max(0.1, c.Value))
		ex := -20
		style, _, _ := pGetWindowLong.Call(w.hwnd, uintptr(ex))
		pSetWindowLong.Call(w.hwnd, uintptr(ex), style|0x80000)
		pSetLayered.Call(w.hwnd, 0, uintptr(byte(v*255)), 2)
	case "resizable":
		gs := -16
		style, _, _ := pGetWindowLong.Call(w.hwnd, uintptr(gs))
		const bits = uintptr(0x00040000 | 0x00010000) // thick frame, maximize box
		if c.On {
			style |= bits
		} else {
			style &^= bits
		}
		pSetWindowLong.Call(w.hwnd, uintptr(gs), style)
		w.pos(0, 0, 0, 0, 0, swpNoSize|swpNoMove|swpNoZ|swpNoActivate|swpFrame)
	case "border":
		w.border = c.On
		w.clip(!c.On, c.W, c.H)
	case "getPosition":
		r := w.rect()
		return map[string]int{"x": int(r.L), "y": int(r.T)}, nil
	case "position":
		w.pos(0, int32(c.X), int32(c.Y), 0, 0, swpNoSize|swpNoZ|swpNoActivate)
	case "clientSize":
		// Grow or shrink the outer window so the page area becomes X by Y pixels.
		show(9)
		o, cl := w.rect(), w.client(c.W, c.H)
		nw := (o.R - o.L) + int32(c.X) - (cl.R - cl.L)
		nh := (o.B - o.T) + int32(c.Y) - (cl.B - cl.T)
		x, y := o.L, o.T
		if c.On { // center on the monitor
			wk := w.monitor().Work
			x = wk.L + max(0, (wk.R-wk.L-nw)/2)
			y = wk.T + max(0, (wk.B-wk.T-nh)/2)
		}
		w.pos(0, x, y, nw, nh, swpNoZ|swpNoActivate)
		if !w.border {
			time.Sleep(60 * time.Millisecond)
			w.clip(true, c.X, c.Y)
		}
	case "fullscreen":
		if c.On == w.fullscreen {
			break
		}
		w.fullscreen = c.On
		if c.On {
			show(9)
			w.saved = w.rect()
			o, cl := w.saved, w.client(c.W, c.H)
			m := w.monitor().Monitor
			w.pos(-1, m.L-(cl.L-o.L), m.T-(cl.T-o.T), (m.R-m.L)+(o.R-o.L)-(cl.R-cl.L), (m.B-m.T)+(o.B-o.T)-(cl.B-cl.T), swpFrame)
			time.Sleep(60 * time.Millisecond)
			w.clip(true, int(m.R-m.L), int(m.B-m.T))
		} else {
			w.clip(false, 0, 0)
			after := -2
			if w.topmost {
				after = -1
			}
			s := w.saved
			w.pos(after, s.L, s.T, s.R-s.L, s.B-s.T, swpFrame)
			if !w.border {
				time.Sleep(60 * time.Millisecond)
				w.clip(true, c.W, c.H)
			}
		}
	case "icon":
		return nil, w.setIcon(c.Path)
	default:
		return nil, fmt.Errorf("unknown window command %q", c.Cmd)
	}
	return nil, nil
}

func (w *Window) setIcon(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	imgs, err := ico.Load(data)
	if err != nil {
		return err
	}
	tmp := filepath.Join(os.TempDir(), fmt.Sprintf("nf-icon-%d.ico", os.Getpid()))
	if err := os.WriteFile(tmp, ico.Encode(imgs), 0o600); err != nil {
		return err
	}
	defer os.Remove(tmp)
	for which, size := range []uintptr{16, 32} {
		h, _, _ := pLoadImage.Call(0, uintptr(unsafe.Pointer(utf16p(tmp))), 1, size, size, 0x10)
		if h == 0 {
			return errors.New("Windows could not load the icon")
		}
		pSendMessage.Call(w.hwnd, 0x80, uintptr(which), h)
	}
	return nil
}

type openFileName struct {
	StructSize                 uint32
	Owner, Instance            uintptr
	Filter, CustomFilter       *uint16
	MaxCustFilter, FilterIndex uint32
	File                       *uint16
	MaxFile                    uint32
	FileTitle                  *uint16
	MaxFileTitle               uint32
	InitialDir, Title          *uint16
	Flags                      uint32
	FileOffset, FileExtension  uint16
	DefExt                     *uint16
	CustData, Hook             uintptr
	TemplateName               *uint16
	Reserved                   uintptr
	DwReserved, FlagsEx        uint32
}

// Compile-time check of the Win32 structure size.
var _ [152]byte = [unsafe.Sizeof(openFileName{})]byte{}

func owner(w *Window) uintptr {
	if w == nil {
		return 0
	}
	return w.hwnd
}

// filterBuf converts "Name|*.a;*.b|All files|*.*" into the double-NUL form.
func filterBuf(f string) []uint16 {
	parts := strings.Split(f, "|")
	if f == "" || len(parts)%2 != 0 {
		parts = []string{"All files (*.*)", "*.*"}
	}
	var out []uint16
	for _, p := range parts {
		u, err := syscall.UTF16FromString(p)
		if err != nil {
			u = []uint16{0}
		}
		out = append(out, u...)
	}
	return append(out, 0)
}

func fileDialog(proc *syscall.LazyProc, w *Window, title, filter, name string, flags uint32) (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	buf := make([]uint16, 4096)
	if u, err := syscall.UTF16FromString(name); err == nil && len(u) < len(buf) {
		copy(buf, u)
	}
	fl := filterBuf(filter)
	o := openFileName{Owner: owner(w), Filter: &fl[0], File: &buf[0], MaxFile: uint32(len(buf)), Title: utf16p(title),
		Flags: flags | 0x00080000 | 0x00000008} // explorer style, keep working directory
	o.StructSize = uint32(unsafe.Sizeof(o))
	r, _, _ := proc.Call(uintptr(unsafe.Pointer(&o)))
	if r == 0 {
		return "", ErrCanceled
	}
	return syscall.UTF16ToString(buf), nil
}

func OpenFile(w *Window, title, filter string) (string, error) {
	return fileDialog(pGetOpenFileName, w, title, filter, "", 0x1000|0x800)
}

func SaveFile(w *Window, title, filter, name string) (string, error) {
	return fileDialog(pGetSaveFileName, w, title, filter, name, 0x2|0x800)
}

type browseInfo struct {
	Owner, Root        uintptr
	DisplayName, Title *uint16
	Flags              uint32
	Callback, LParam   uintptr
	Image              int32
}

func OpenFolder(w *Window, title string) (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if hr, _, _ := pCoInitializeEx.Call(0, 2); int32(hr) >= 0 {
		defer pCoUninitialize.Call()
	}
	name := make([]uint16, 260)
	bi := browseInfo{Owner: owner(w), DisplayName: &name[0], Title: utf16p(title), Flags: 0x1 | 0x40}
	pidl, _, _ := pBrowseForFolder.Call(uintptr(unsafe.Pointer(&bi)))
	if pidl == 0 {
		return "", ErrCanceled
	}
	defer pCoTaskMemFree.Call(pidl)
	path := make([]uint16, 32768)
	if r, _, _ := pGetPathFromIDList.Call(pidl, uintptr(unsafe.Pointer(&path[0]))); r == 0 {
		return "", errors.New("that folder has no file system path")
	}
	return syscall.UTF16ToString(path), nil
}

func openClipboard(f func() error) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	for i := 0; ; i++ {
		if r, _, _ := pOpenClipboard.Call(0); r != 0 {
			break
		}
		if i == 20 {
			return errors.New("the clipboard is in use by another program")
		}
		time.Sleep(15 * time.Millisecond)
	}
	defer pCloseClipboard.Call()
	return f()
}

func ClipboardRead() (string, error) {
	var out string
	err := openClipboard(func() error {
		h, _, _ := pGetClipboardData.Call(13)
		if h == 0 {
			return nil
		}
		n, _, _ := pGlobalSize.Call(h)
		p, _, _ := pGlobalLock.Call(h)
		if p == 0 || n < 2 {
			return nil
		}
		defer pGlobalUnlock.Call(h)
		buf := make([]uint16, n/2)
		pMoveMemory.Call(uintptr(unsafe.Pointer(&buf[0])), p, uintptr(len(buf)*2))
		out = syscall.UTF16ToString(buf)
		return nil
	})
	return out, err
}

// ClipboardWrite replaces the clipboard text; an empty string clears the clipboard.
func ClipboardWrite(s string) error {
	return openClipboard(func() error {
		pEmptyClipboard.Call()
		if s == "" {
			return nil
		}
		u, err := syscall.UTF16FromString(strings.ReplaceAll(s, "\x00", ""))
		if err != nil {
			return err
		}
		h, _, _ := pGlobalAlloc.Call(2, uintptr(len(u)*2))
		p, _, _ := pGlobalLock.Call(h)
		if p == 0 {
			return errors.New("out of memory")
		}
		pMoveMemory.Call(p, uintptr(unsafe.Pointer(&u[0])), uintptr(len(u)*2))
		pGlobalUnlock.Call(h)
		if r, _, _ := pSetClipboardData.Call(13, h); r == 0 {
			pGlobalFree.Call(h)
			return errors.New("could not write to the clipboard")
		}
		return nil
	})
}

func OSName() string {
	var v struct {
		Size, Major, Minor, Build, Platform uint32
		CSD                                 [128]uint16
	}
	v.Size = uint32(unsafe.Sizeof(v))
	pRtlGetVersion.Call(uintptr(unsafe.Pointer(&v)))
	name := fmt.Sprintf("Windows %d.%d", v.Major, v.Minor)
	if v.Major == 10 {
		name = "Windows 10"
		if v.Build >= 22000 {
			name = "Windows 11"
		}
	}
	return fmt.Sprintf("%s (build %d)", name, v.Build)
}

func ScreenSize() (int, int, bool) {
	w, _, _ := pGetSystemMetrics.Call(0)
	h, _, _ := pGetSystemMetrics.Call(1)
	return int(w), int(h), w > 0
}

func shellOpen(file string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	r, _, _ := pShellExecute.Call(0, uintptr(unsafe.Pointer(utf16p("open"))), uintptr(unsafe.Pointer(utf16p(file))), 0, 0, 1)
	if r <= 32 {
		return fmt.Errorf("Windows could not open %s (code %d)", file, r)
	}
	return nil
}

func OpenURL(u string) error { return shellOpen(u) }

// Reveal shows a folder, or a file selected inside its folder, in Explorer.
func Reveal(p string) error {
	st, err := os.Stat(p)
	if err != nil {
		return err
	}
	if st.IsDir() {
		return shellOpen(p)
	}
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + filepath.Clean(p) + `"`}
	return cmd.Start()
}

func Drives() []string {
	mask, _, _ := pLogicalDrives.Call()
	var out []string
	for i := 0; i < 26; i++ {
		if mask&(1<<i) != 0 {
			out = append(out, string(rune('A'+i))+`:\`)
		}
	}
	return out
}

// Fatal shows an error box; GUI programs have no console to print to.
func Fatal(title, msg string) {
	pMessageBox.Call(0, uintptr(unsafe.Pointer(utf16p(msg))), uintptr(unsafe.Pointer(utf16p(title))), 0x10)
}
