// Command stamp adds the NodeForge icon, version information and manifest to the editor EXE.
package main

import (
	"log"
	"os"

	"nodeforge/internal/exporter"
	"nodeforge/internal/ico"
	"nodeforge/internal/pefile"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: stamp file.exe")
	}
	exe, err := os.ReadFile(os.Args[1])
	check(err)
	imgs, err := ico.Load(exporter.DefaultIcon)
	check(err)
	res := append(ico.Resources(imgs),
		pefile.Resource{Type: pefile.RTVersion, ID: 1, Data: pefile.VersionInfo("NodeForge", "NodeForge - Visual Windows Application Builder", "NodeForge.exe")},
		pefile.Resource{Type: pefile.RTManifest, ID: 1, Data: []byte(pefile.Manifest)})
	exe, err = pefile.AddResources(exe, res)
	check(err)
	check(pefile.FixChecksum(exe))
	check(os.WriteFile(os.Args[1], exe, 0o755))
}

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}
