// Package bridge exposes operating system services to a running user application:
// window control, files, dialogs, clipboard and system information.
package bridge

import (
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"nodeforge/internal/host"
	"nodeforge/internal/native"
)

const maxText = 16 << 20

type Env struct {
	AppDir  string // base folder for relative paths
	AppPath string
	// AssetFile returns a real file holding an application asset (for the window icon).
	AssetFile func(rel string) (string, func(), error)
	Restart   func() error
	Quit      func()
}

type pathArg struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type DirEntry struct {
	Name string `json:"name"`
	Dir  bool   `json:"dir"`
	Size int64  `json:"size"`
}

type Listing struct {
	Path    string     `json:"path"`
	Parent  string     `json:"parent"`
	Sep     string     `json:"sep"`
	Entries []DirEntry `json:"entries"`
	Roots   []string   `json:"roots"`
}

// Browse lists a folder for the built-in retro file dialog.
func Browse(dir string) (*Listing, error) {
	if dir == "" {
		dir, _ = os.UserHomeDir()
	}
	dir = filepath.Clean(dir)
	// Walk up to the nearest folder that exists, so a not-yet-created default still opens.
	for {
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			break
		}
		up := filepath.Dir(dir)
		if up == dir {
			break
		}
		dir = up
	}
	list, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := &Listing{Path: dir, Sep: string(filepath.Separator), Entries: []DirEntry{}, Roots: native.Drives()}
	if up := filepath.Dir(dir); up != dir {
		out.Parent = up
	}
	if home, err := os.UserHomeDir(); err == nil {
		out.Roots = append(out.Roots, home)
	}
	for _, e := range list {
		if strings.HasPrefix(e.Name(), ".") {
			continue
		}
		var size int64
		if i, err := e.Info(); err == nil {
			size = i.Size()
		}
		out.Entries = append(out.Entries, DirEntry{e.Name(), e.IsDir(), size})
	}
	sort.Slice(out.Entries, func(i, j int) bool {
		a, b := out.Entries[i], out.Entries[j]
		if a.Dir != b.Dir {
			return a.Dir
		}
		return strings.ToLower(a.Name) < strings.ToLower(b.Name)
	})
	return out, nil
}

// Register adds the runtime services to a server.
func Register(s *host.Server, env Env) {
	var mu sync.Mutex
	var win *native.Window
	window := func() *native.Window { mu.Lock(); defer mu.Unlock(); return win }

	abs := func(p string) (string, error) {
		if strings.TrimSpace(p) == "" {
			return "", errors.New("the file path is empty")
		}
		if !filepath.IsAbs(p) {
			p = filepath.Join(env.AppDir, p)
		}
		return filepath.Clean(p), nil
	}
	onPath := func(name string, fn func(p string, a pathArg) (any, error)) {
		host.Bind(s, name, func(a pathArg) (any, error) {
			p, err := abs(a.Path)
			if err != nil {
				return nil, err
			}
			return fn(p, a)
		})
	}
	onPath("fs.read", func(p string, _ pathArg) (any, error) {
		f, err := os.Open(p)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		b, err := io.ReadAll(io.LimitReader(f, maxText+1))
		if err != nil {
			return nil, err
		}
		if len(b) > maxText {
			return nil, errors.New("file is larger than 16 MB")
		}
		return strings.TrimPrefix(string(b), "\ufeff"), nil
	})
	onPath("fs.readDataURL", func(p string, _ pathArg) (any, error) {
		switch strings.ToLower(filepath.Ext(p)) {
		case ".png", ".jpg", ".jpeg", ".bmp", ".gif":
		default:
			return nil, errors.New("supported image formats are PNG, JPG, JPEG, BMP and GIF")
		}
		st, err := os.Stat(p)
		if err != nil {
			return nil, err
		}
		if st.Size() > 32<<20 {
			return nil, errors.New("image is larger than 32 MB")
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil, err
		}
		return "data:" + host.ContentType(p) + ";base64," + base64.StdEncoding.EncodeToString(b), nil
	})
	onPath("fs.write", func(p string, a pathArg) (any, error) { return nil, os.WriteFile(p, []byte(a.Content), 0o644) })
	onPath("fs.append", func(p string, a pathArg) (any, error) {
		f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
		if err != nil {
			return nil, err
		}
		_, err = f.WriteString(a.Content)
		if cerr := f.Close(); err == nil {
			err = cerr
		}
		return nil, err
	})
	onPath("fs.delete", func(p string, _ pathArg) (any, error) {
		st, err := os.Stat(p)
		if err != nil {
			return nil, err
		}
		if st.IsDir() {
			return nil, errors.New("Delete File does not delete folders")
		}
		return nil, os.Remove(p)
	})
	onPath("fs.exists", func(p string, _ pathArg) (any, error) {
		st, err := os.Stat(p)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
		return err == nil && !st.IsDir(), nil
	})
	onPath("fs.mkdir", func(p string, _ pathArg) (any, error) { return nil, os.MkdirAll(p, 0o755) })
	onPath("fs.abs", func(p string, _ pathArg) (any, error) { return p, nil })
	host.Bind(s, "fs.browse", func(a pathArg) (any, error) { return Browse(a.Path) })

	type dlg struct {
		Kind   string `json:"kind"`
		Title  string `json:"title"`
		Filter string `json:"filter"`
		Name   string `json:"name"`
	}
	host.Bind(s, "dialog.native", func(d dlg) (any, error) {
		var p string
		var err error
		switch d.Kind {
		case "open":
			p, err = native.OpenFile(window(), d.Title, d.Filter)
		case "save":
			p, err = native.SaveFile(window(), d.Title, d.Filter, d.Name)
		default:
			p, err = native.OpenFolder(window(), d.Title)
		}
		switch {
		case errors.Is(err, native.ErrUnsupported):
			return map[string]any{"unsupported": true, "start": env.AppDir}, nil
		case errors.Is(err, native.ErrCanceled):
			return map[string]any{"path": ""}, nil
		case err != nil:
			return nil, err
		}
		return map[string]any{"path": p}, nil
	})

	host.Bind(s, "clip.read", func(struct{}) (any, error) { return native.ClipboardRead() })
	host.Bind(s, "clip.write", func(a pathArg) (any, error) { return nil, native.ClipboardWrite(a.Content) })

	host.Bind(s, "sys.info", func(struct{}) (any, error) {
		computer, _ := os.Hostname()
		name := os.Getenv("USERNAME")
		if u, err := user.Current(); err == nil && name == "" {
			name = u.Username
		}
		w, h, _ := native.ScreenSize()
		return map[string]any{"os": native.OSName(), "computer": computer, "user": name,
			"appDir": env.AppDir, "appPath": env.AppPath, "screenW": w, "screenH": h}, nil
	})
	host.Bind(s, "sys.openURL", func(a pathArg) (any, error) {
		u, err := url.Parse(strings.TrimSpace(a.Path))
		if err != nil || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto") {
			return nil, errors.New("Open URL accepts only http, https and mailto addresses")
		}
		return nil, native.OpenURL(u.String())
	})
	host.Bind(s, "sys.openApp", func(a struct {
		Path string   `json:"path"`
		Args []string `json:"args"`
	}) (any, error) {
		if a.Path == "" {
			return nil, errors.New("no program was given")
		}
		p := a.Path
		// Bare names such as notepad.exe are found on the PATH.
		if !filepath.IsAbs(p) && strings.ContainsAny(p, `/\`) {
			p = filepath.Join(env.AppDir, p)
		}
		cmd := exec.Command(p, a.Args...)
		cmd.Dir = env.AppDir
		if err := cmd.Start(); err != nil {
			return nil, fmt.Errorf("could not start %s: %w", a.Path, err)
		}
		go cmd.Wait()
		return nil, nil
	})
	host.Bind(s, "sys.restart", func(struct{}) (any, error) {
		if env.Restart == nil {
			return nil, errors.New("restart is not available")
		}
		return nil, env.Restart()
	})

	host.Bind(s, "win.attach", func(a struct {
		Marker string `json:"marker"`
	}) (any, error) {
		w, err := native.Find(a.Marker)
		if err != nil {
			return map[string]any{"native": false, "reason": err.Error()}, nil
		}
		mu.Lock()
		win = w
		mu.Unlock()
		return map[string]any{"native": true}, nil
	})
	host.Bind(s, "win.cmd", func(c native.Command) (any, error) {
		w := window()
		if w == nil {
			return map[string]any{"native": false}, nil
		}
		if c.Cmd == "icon" {
			if env.AssetFile == nil {
				return nil, errors.New("window icons are not available")
			}
			file, done, err := env.AssetFile(c.Path)
			if err != nil {
				return nil, err
			}
			defer done()
			c.Path = file
		}
		v, err := w.Do(c)
		return map[string]any{"native": true, "value": v}, err
	})
	host.Bind(s, "app.quit", func(struct{}) (any, error) {
		if w := window(); w != nil {
			w.Do(native.Command{Cmd: "close"})
		}
		if env.Quit != nil {
			env.Quit()
		}
		return nil, nil
	})
}
