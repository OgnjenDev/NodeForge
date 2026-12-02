//go:build !windows

package native

import (
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"sync"
)

type Window struct{}

func Init()                             {}
func Find(string) (*Window, error)      { return nil, ErrUnsupported }
func (*Window) Do(Command) (any, error) { return nil, ErrUnsupported }
func OpenFile(*Window, string, string) (string, error) {
	return "", ErrUnsupported
}
func SaveFile(*Window, string, string, string) (string, error) {
	return "", ErrUnsupported
}
func OpenFolder(*Window, string) (string, error) { return "", ErrUnsupported }
func OSName() string                             { return runtime.GOOS + "/" + runtime.GOARCH }
func ScreenSize() (int, int, bool)               { return 0, 0, false }
func Fatal(title, msg string)                    { fmt.Fprintln(os.Stderr, title+": "+msg) }
func Drives() []string                           { return nil }

var clip struct {
	sync.Mutex
	text string
}

// The development fallback keeps the clipboard in memory.
func ClipboardRead() (string, error) {
	clip.Lock()
	defer clip.Unlock()
	return clip.text, nil
}
func ClipboardWrite(s string) error {
	clip.Lock()
	defer clip.Unlock()
	clip.text = s
	return nil
}

func OpenURL(u string) error { return exec.Command("xdg-open", u).Start() }
func Reveal(p string) error  { return exec.Command("xdg-open", p).Start() }
