// Package logx writes the application log file.
package logx

import (
	"io"
	"log"
	"os"
	"path/filepath"
)

// Init sends the standard logger to <dir>/<name>.log (and stderr). It keeps one old copy.
func Init(dir, name string) string {
	os.MkdirAll(dir, 0o755)
	p := filepath.Join(dir, name+".log")
	if st, err := os.Stat(p); err == nil && st.Size() > 2<<20 {
		os.Rename(p, p+".old")
	}
	f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return ""
	}
	// The file comes first: a GUI program has no stderr, and a failed write there must not stop it.
	log.SetOutput(io.MultiWriter(f, quiet{os.Stderr}))
	return p
}

type quiet struct{ w io.Writer }

func (q quiet) Write(b []byte) (int, error) { q.w.Write(b); return len(b), nil }
