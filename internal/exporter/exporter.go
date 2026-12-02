// Package exporter turns a project into a standalone Windows executable.
//
// NodeForge ships a precompiled native runtime (a real 64-bit Windows program).
// Building adds the project's icon, version information and manifest as PE
// resources, sets the console or GUI subsystem, and packs the application logic
// and assets into the executable. The result is verified by reading it back.
package exporter

import (
	"bytes"
	"crypto/sha256"
	"debug/pe"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"nodeforge/internal/ico"
	"nodeforge/internal/payload"
	"nodeforge/internal/pefile"
	"nodeforge/internal/project"
)

//go:embed default.png
var DefaultIcon []byte

type Options struct {
	ProjectFile string `json:"path"`
	ProjectText string `json:"project"`
	OutDir      string `json:"outDir"`
	ExeName     string `json:"exeName"`
	AppName     string `json:"appName"`
	WindowTitle string `json:"windowTitle"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	Fullscreen  bool   `json:"fullscreen"`
	Mode        string `json:"mode"`
	Console     bool   `json:"console"`
	Icon        string `json:"icon"`
}

type Result struct {
	Path     string   `json:"path"`
	Size     int64    `json:"size"`
	SHA256   string   `json:"sha256"`
	Assets   int      `json:"assets"`
	Warnings []string `json:"warnings"`
}

// Progress receives one message per build step.
type Progress func(percent int, message string)

type ValidationError []string

func (v ValidationError) Error() string { return "build stopped:\n  " + strings.Join(v, "\n  ") }

// assetRefs collects every "Assets/..." string used by the design and the logic.
func assetRefs(v any, where string, out map[string]string) {
	switch x := v.(type) {
	case string:
		if strings.HasPrefix(x, "Assets/") {
			out[x] = where
		}
	case map[string]any:
		for _, c := range x {
			assetRefs(c, where, out)
		}
	case []any:
		for _, c := range x {
			assetRefs(c, where, out)
		}
	}
}

// Build writes the executable. stub is the runtime program; allowNonPE exists for
// development tests that export with a runtime compiled for the host system.
func Build(o Options, stub []byte, allowNonPE bool, progress Progress) (*Result, error) {
	if progress == nil {
		progress = func(int, string) {}
	}
	if o.ProjectFile == "" {
		return nil, errors.New("save the project before building")
	}
	root := filepath.Dir(o.ProjectFile)
	raw := []byte(o.ProjectText)
	if len(raw) == 0 {
		var err error
		if raw, err = os.ReadFile(o.ProjectFile); err != nil {
			return nil, err
		}
	}

	progress(5, "Validating project...")
	p, err := project.Parse(raw)
	if err != nil {
		return nil, err
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	progress(12, "Validating node connections...")
	if e := p.CheckGraphs(); len(e) > 0 {
		return nil, ValidationError(e)
	}
	progress(18, "Validating element IDs...")
	if e := p.CheckIDs(); len(e) > 0 {
		return nil, ValidationError(e)
	}

	progress(25, "Checking assets...")
	refs := map[string]string{}
	for _, e := range p.Elements {
		assetRefs(map[string]any(e.Props), "element "+e.ID, refs)
	}
	for _, g := range p.Graphs {
		for _, n := range g.Nodes {
			assetRefs(map[string]any(n.Props), "graph "+g.Name+", node "+n.ID, refs)
		}
	}
	assetRefs(doc["variables"], "variables", refs)
	if p.Settings.Icon != "" {
		refs[p.Settings.Icon] = "project icon"
	}
	var missing []string
	for rel, where := range refs {
		file, err := project.Resolve(root, rel)
		if err != nil {
			missing = append(missing, err.Error()+" ("+where+")")
		} else if st, err := os.Stat(file); err != nil || !st.Mode().IsRegular() {
			missing = append(missing, "Missing asset "+rel+" used by "+where)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		return nil, ValidationError(missing)
	}

	progress(32, "Checking build settings...")
	name := strings.TrimSpace(o.ExeName)
	if strings.HasSuffix(strings.ToLower(name), ".exe") {
		name = name[:len(name)-4]
	}
	name = project.SafeName(name)
	if name == "" {
		return nil, errors.New("enter a valid EXE file name")
	}
	name += ".exe"
	if o.OutDir == "" {
		o.OutDir = filepath.Join(root, "Build")
	}
	if !filepath.IsAbs(o.OutDir) {
		return nil, errors.New("the output directory must be a full path")
	}
	if o.Mode != "debug" {
		o.Mode = "release"
	}
	if o.AppName == "" {
		o.AppName = p.Settings.AppName
	}
	if o.WindowTitle == "" {
		o.WindowTitle = p.Settings.WindowTitle
	}
	if o.Width == 0 {
		o.Width = p.Settings.Width
	}
	if o.Height == 0 {
		o.Height = p.Settings.Height
	}
	if o.Width < 120 || o.Height < 80 || o.Width > 10000 || o.Height > 10000 {
		return nil, errors.New("window size must be between 120x80 and 10000x10000")
	}
	if len(stub) == 0 {
		return nil, errors.New("this copy of NodeForge has no runtime program inside; reinstall NodeForge")
	}
	isPE := len(stub) > 2 && string(stub[:2]) == "MZ"
	if !isPE && !allowNonPE {
		return nil, errors.New("the runtime program is not a Windows executable")
	}

	progress(42, "Generating application runtime...")
	exe := append([]byte(nil), stub...)
	var warnings []string
	if isPE {
		iconData := DefaultIcon
		icon := o.Icon
		if icon == "" {
			icon = p.Settings.Icon
		}
		if icon != "" {
			file := icon
			if strings.HasPrefix(icon, "Assets/") {
				if file, err = project.Resolve(root, icon); err != nil {
					return nil, err
				}
			}
			if iconData, err = os.ReadFile(file); err != nil {
				return nil, fmt.Errorf("cannot read the application icon: %w", err)
			}
		}
		imgs, err := ico.Load(iconData)
		if err != nil {
			return nil, fmt.Errorf("application icon: %w", err)
		}
		res := ico.Resources(imgs)
		res = append(res,
			pefile.Resource{Type: pefile.RTVersion, ID: 1, Data: pefile.VersionInfo(o.AppName, o.AppName, name)},
			pefile.Resource{Type: pefile.RTManifest, ID: 1, Data: []byte(pefile.Manifest)})
		if exe, err = pefile.AddResources(exe, res); err != nil {
			return nil, fmt.Errorf("adding resources: %w", err)
		}
		if err := pefile.SetSubsystem(exe, o.Console); err != nil {
			return nil, err
		}
	}

	progress(55, "Generating application logic...")
	settings, _ := doc["settings"].(map[string]any)
	if settings == nil {
		return nil, errors.New("the project has no settings")
	}
	settings["appName"], settings["windowTitle"] = o.AppName, o.WindowTitle
	settings["width"], settings["height"], settings["fullscreen"] = o.Width, o.Height, o.Fullscreen
	if o.Icon != "" && strings.HasPrefix(o.Icon, "Assets/") {
		settings["icon"] = o.Icon
	}
	delete(doc, "editor")
	delete(doc, "build")
	doc["runtime"] = map[string]any{"mode": o.Mode, "console": o.Console, "builtAt": time.Now().UTC().Format(time.RFC3339)}
	appJSON, err := json.Marshal(doc)
	if err != nil {
		return nil, err
	}

	progress(65, "Including assets...")
	files := map[string][]byte{"app.json": appJSON}
	list, err := project.ListAssets(root)
	if err != nil {
		return nil, fmt.Errorf("reading assets: %w", err)
	}
	var total int64
	for _, rel := range list {
		b, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
		if err != nil {
			return nil, fmt.Errorf("reading %s: %w", rel, err)
		}
		if total += int64(len(b)); total > 1<<30 {
			return nil, errors.New("assets are larger than 1 GB in total")
		}
		files[rel] = b
		progress(65, "  + "+rel)
	}
	gen := filepath.Join(root, "Generated")
	if err := os.MkdirAll(gen, 0o755); err != nil {
		return nil, err
	}
	manifest, _ := json.MarshalIndent(map[string]any{"application": o.AppName, "exe": name, "mode": o.Mode, "console": o.Console, "assets": list}, "", "  ")
	if err := os.WriteFile(filepath.Join(gen, "app.json"), appJSON, 0o644); err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(gen, "manifest.json"), manifest, 0o644); err != nil {
		return nil, err
	}

	progress(78, "Packaging executable...")
	archive, err := payload.Pack(files)
	if err != nil {
		return nil, err
	}
	final := payload.Attach(exe, archive)
	if isPE {
		if err := pefile.FixChecksum(final); err != nil {
			return nil, err
		}
	}

	progress(86, "Writing "+name+"...")
	if err := os.MkdirAll(o.OutDir, 0o755); err != nil {
		return nil, fmt.Errorf("cannot create the output directory: %w", err)
	}
	out := filepath.Join(o.OutDir, name)
	if err := project.WriteAtomic(out, final); err != nil {
		if errors.Is(err, fs.ErrPermission) {
			return nil, fmt.Errorf("cannot write %s. Close the application if it is running, or choose another folder (%v)", out, err)
		}
		return nil, fmt.Errorf("cannot write %s: %w", out, err)
	}
	os.Chmod(out, 0o755)

	progress(94, "Verifying executable...")
	if err := Verify(out, files, isPE); err != nil {
		os.Remove(out)
		return nil, fmt.Errorf("verification failed: %w", err)
	}
	sum := sha256.Sum256(final)
	progress(100, "Build succeeded: "+out)
	return &Result{Path: out, Size: int64(len(final)), SHA256: hex.EncodeToString(sum[:]), Assets: len(list), Warnings: warnings}, nil
}

// Verify reads the finished file back: a valid x64 PE image carrying exactly the packed files.
func Verify(path string, want map[string][]byte, isPE bool) error {
	if isPE {
		f, err := pe.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		if f.Machine != pe.IMAGE_FILE_MACHINE_AMD64 {
			return errors.New("not a 64-bit x86 program")
		}
		if f.Section(".rsrc") == nil {
			return errors.New("resources are missing")
		}
	}
	got, err := payload.Read(path)
	if err != nil {
		return err
	}
	for n, b := range want {
		if !bytes.Equal(got[n], b) {
			return errors.New("packed file differs: " + n)
		}
	}
	if len(got) != len(want) {
		return errors.New("unexpected files in package")
	}
	return nil
}
