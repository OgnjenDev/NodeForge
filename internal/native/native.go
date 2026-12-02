// Package native wraps the operating system features NodeForge needs. The Windows
// implementation calls Win32 directly; other systems (used for development tests)
// report ErrUnsupported so callers can fall back.
package native

import "errors"

var (
	ErrUnsupported = errors.New("not supported on this operating system")
	ErrCanceled    = errors.New("canceled")
)

// Command is a window operation requested by the application page.
type Command struct {
	Cmd   string  `json:"cmd"`
	On    bool    `json:"on"`
	X     int     `json:"x"`
	Y     int     `json:"y"`
	W     int     `json:"w"`
	H     int     `json:"h"`
	Value float64 `json:"value"`
	Path  string  `json:"path"`
}
