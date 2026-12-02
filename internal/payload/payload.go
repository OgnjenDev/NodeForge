// Package payload defines how a project is packed into an exported EXE:
// [runtime PE image][zip archive][uint64 zip length][16 byte magic].
// Windows ignores data after the last PE section, so the file stays a valid EXE.
package payload

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"sort"
)

const Magic = "NODEFORGE-PAY-01"

var ErrNone = errors.New("this executable contains no NodeForge application data")

// Pack zips the files (name -> content) in a stable order.
func Pack(files map[string][]byte) ([]byte, error) {
	names := make([]string, 0, len(files))
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, n := range names {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: n, Method: zip.Deflate})
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(files[n]); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Attach appends a packed archive to an executable image.
func Attach(exe, archive []byte) []byte {
	out := make([]byte, 0, len(exe)+len(archive)+24)
	out = append(out, exe...)
	out = append(out, archive...)
	var n [8]byte
	binary.LittleEndian.PutUint64(n[:], uint64(len(archive)))
	out = append(out, n[:]...)
	return append(out, Magic...)
}

// Read loads every file of the archive attached to the executable at path.
func Read(path string) (map[string][]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if st.Size() < 24 {
		return nil, ErrNone
	}
	tail := make([]byte, 24)
	if _, err := f.ReadAt(tail, st.Size()-24); err != nil {
		return nil, err
	}
	if string(tail[8:]) != Magic {
		return nil, ErrNone
	}
	n := int64(binary.LittleEndian.Uint64(tail[:8]))
	if n <= 0 || n > st.Size()-24 {
		return nil, errors.New("application data is damaged (bad length)")
	}
	zr, err := zip.NewReader(io.NewSectionReader(f, st.Size()-24-n, n), n)
	if err != nil {
		return nil, errors.New("application data is damaged: " + err.Error())
	}
	files := map[string][]byte{}
	for _, zf := range zr.File {
		r, err := zf.Open()
		if err != nil {
			return nil, err
		}
		b, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			return nil, errors.New("application data is damaged: " + err.Error())
		}
		files[zf.Name] = b
	}
	return files, nil
}
