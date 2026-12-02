// Package web embeds the pages shared by the builder preview and exported applications.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:runtime
var runtimeFiles embed.FS

//go:embed all:shared
var shared embed.FS

func sub(f embed.FS, dir string) fs.FS {
	s, err := fs.Sub(f, dir)
	if err != nil {
		panic(err)
	}
	return s
}

func Runtime() fs.FS { return sub(runtimeFiles, "runtime") }
func Shared() fs.FS  { return sub(shared, "shared") }
