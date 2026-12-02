// Package project reads, writes and validates .vproj files and manages project folders.
package project

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	Format  = "nodeforge-project"
	Version = 1
	maxFile = 32 << 20
	backups = 20
)

var Folders = []string{"Assets/Images", "Assets/Icons", "Assets/Fonts", "Assets/Media", "Source", "Generated", "Build", "ProjectSettings", "Backups"}

type Settings struct {
	AppName     string  `json:"appName"`
	WindowTitle string  `json:"windowTitle"`
	Width       int     `json:"width"`
	Height      int     `json:"height"`
	Background  string  `json:"background"`
	Icon        string  `json:"icon"`
	Resizable   bool    `json:"resizable"`
	Border      bool    `json:"border"`
	Fullscreen  bool    `json:"fullscreen"`
	AlwaysOnTop bool    `json:"alwaysOnTop"`
	Opacity     float64 `json:"opacity"`
	Theme       string  `json:"theme"`
}

type Element struct {
	ID     string         `json:"id"`
	Type   string         `json:"type"`
	Parent string         `json:"parent"`
	Props  map[string]any `json:"props"`
}

type Pin struct {
	Node string `json:"node"`
	Pin  string `json:"pin"`
}

type Graph struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Nodes []struct {
		ID    string         `json:"id"`
		Type  string         `json:"type"`
		Props map[string]any `json:"props"`
	} `json:"nodes"`
	Links []struct {
		From Pin `json:"from"`
		To   Pin `json:"to"`
	} `json:"links"`
}

// Project holds the fields the Go side needs. The file itself is stored as sent by the
// editor, so editor-only data (positions, views, comments) is always preserved.
type Project struct {
	Format    string    `json:"format"`
	Version   int       `json:"version"`
	Name      string    `json:"name"`
	Settings  Settings  `json:"settings"`
	Elements  []Element `json:"elements"`
	Graphs    []Graph   `json:"graphs"`
	Variables []struct {
		Name string `json:"name"`
		Type string `json:"type"`
	} `json:"variables"`
}

func Parse(b []byte) (*Project, error) {
	var p Project
	if err := json.Unmarshal(bytes.TrimPrefix(b, []byte("\xef\xbb\xbf")), &p); err != nil {
		return nil, fmt.Errorf("the project file is not valid JSON: %w", err)
	}
	if p.Format != Format {
		return nil, errors.New("this is not a NodeForge project file")
	}
	if p.Version > Version {
		return nil, fmt.Errorf("this project needs a newer NodeForge (file version %d)", p.Version)
	}
	if p.Settings.Width < 1 || p.Settings.Height < 1 {
		return nil, errors.New("the project has an invalid window size")
	}
	return &p, nil
}

var idRe = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)

// CheckIDs finds bad or duplicate element IDs and broken containers.
func (p *Project) CheckIDs() []string {
	var out []string
	ids := map[string]bool{}
	for _, e := range p.Elements {
		if !idRe.MatchString(e.ID) {
			out = append(out, fmt.Sprintf("Invalid element ID %q", e.ID))
		}
		k := strings.ToLower(e.ID)
		if ids[k] {
			out = append(out, fmt.Sprintf("Duplicate element ID %q", e.ID))
		}
		ids[k] = true
	}
	parents := map[string]string{}
	for _, e := range p.Elements {
		parents[e.ID] = e.Parent
	}
	for _, e := range p.Elements {
		seen := map[string]bool{e.ID: true}
		for q := e.Parent; q != ""; q = parents[q] {
			if _, ok := parents[q]; !ok {
				out = append(out, fmt.Sprintf("Element %q has a missing container %q", e.ID, q))
				break
			}
			if seen[q] {
				out = append(out, fmt.Sprintf("Element %q is inside itself", e.ID))
				break
			}
			seen[q] = true
		}
	}
	return out
}

// CheckGraphs finds broken node connections.
func (p *Project) CheckGraphs() []string {
	var out []string
	for _, g := range p.Graphs {
		nodes := map[string]bool{}
		for _, n := range g.Nodes {
			if nodes[n.ID] {
				out = append(out, fmt.Sprintf("Graph %q: duplicate node %s", g.Name, n.ID))
			}
			nodes[n.ID] = true
		}
		inputs := map[Pin]bool{}
		for _, l := range g.Links {
			if !nodes[l.From.Node] || !nodes[l.To.Node] {
				out = append(out, fmt.Sprintf("Graph %q: connection to a missing node (%s to %s)", g.Name, l.From.Node, l.To.Node))
			}
			if l.To.Pin != "exec" && inputs[l.To] {
				out = append(out, fmt.Sprintf("Graph %q: input %s.%s has two connections", g.Name, l.To.Node, l.To.Pin))
			}
			inputs[l.To] = true
		}
	}
	return out
}

// SafeName turns a display name into a file name Windows accepts.
func SafeName(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return -1
		}
		return r
	}, s)
	s = strings.Trim(s, " .")
	up := strings.ToUpper(strings.SplitN(s, ".", 2)[0])
	if up == "CON" || up == "PRN" || up == "AUX" || up == "NUL" || regexp.MustCompile(`^(COM|LPT)\d$`).MatchString(up) {
		s = "_" + s
	}
	if len([]rune(s)) > 80 {
		s = string([]rune(s)[:80])
	}
	return s
}

// WriteAtomic replaces a file without ever leaving it half written.
func WriteAtomic(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".nf-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		os.Chmod(tmp, 0o644)
		err = os.Rename(tmp, path)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

func pretty(raw []byte) []byte {
	var out bytes.Buffer
	if json.Indent(&out, raw, "", "  ") != nil {
		return raw
	}
	return out.Bytes()
}

// Create makes the folder layout and the initial project file inside parent/name.
func Create(parent, name string, raw []byte, iconSource string) (string, []byte, error) {
	name = SafeName(name)
	if name == "" {
		return "", nil, errors.New("enter a valid project name")
	}
	if !filepath.IsAbs(parent) {
		return "", nil, errors.New("the project directory must be a full path")
	}
	root := filepath.Join(parent, name)
	file := filepath.Join(root, name+".vproj")
	if entries, err := os.ReadDir(root); err == nil && len(entries) > 0 {
		return "", nil, fmt.Errorf("the folder %s already exists and is not empty", root)
	}
	if _, err := Parse(raw); err != nil {
		return "", nil, err
	}
	for _, d := range Folders {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			return "", nil, err
		}
	}
	if iconSource != "" {
		rel, err := ImportAsset(root, iconSource, "Icons")
		if err != nil {
			return "", nil, fmt.Errorf("could not import the icon: %w", err)
		}
		var m map[string]any
		json.Unmarshal(raw, &m)
		if s, ok := m["settings"].(map[string]any); ok {
			s["icon"] = rel
		}
		raw, _ = json.Marshal(m)
	}
	raw = pretty(raw)
	if err := WriteAtomic(file, raw); err != nil {
		return "", nil, err
	}
	writeSettingsCopy(root, raw)
	return file, raw, nil
}

func writeSettingsCopy(root string, raw []byte) {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil {
		return
	}
	dir := filepath.Join(root, "ProjectSettings")
	os.MkdirAll(dir, 0o755)
	for key, name := range map[string]string{"settings": "settings.json", "build": "build.json"} {
		if v, ok := m[key]; ok {
			WriteAtomic(filepath.Join(dir, name), pretty(v))
		}
	}
}

func autosavePath(file string) string {
	return filepath.Join(filepath.Dir(file), "ProjectSettings", filepath.Base(file)+".autosave")
}

type LoadResult struct {
	Path     string `json:"path"`
	Text     string `json:"text"`
	Recovery string `json:"recovery"`
	Damaged  string `json:"damaged"`
}

// Load reads a project and reports newer unsaved work (autosave) if there is any.
// If the project file is damaged but an autosave or backup is valid, that is offered.
func Load(file string) (*LoadResult, error) {
	if !strings.EqualFold(filepath.Ext(file), ".vproj") {
		return nil, errors.New("choose a .vproj file")
	}
	b, err := readLimited(file)
	if err != nil {
		return nil, fmt.Errorf("cannot read the project: %w", err)
	}
	res := &LoadResult{Path: file, Text: string(b)}
	_, perr := Parse(b)
	if a, err := readLimited(autosavePath(file)); err == nil {
		if _, aerr := Parse(a); aerr == nil && !bytes.Equal(pretty(a), pretty(b)) {
			ast, _ := os.Stat(autosavePath(file))
			fst, _ := os.Stat(file)
			if perr != nil || ast.ModTime().After(fst.ModTime()) {
				res.Recovery = string(a)
			}
		}
	}
	if perr != nil {
		res.Damaged = perr.Error()
		res.Text = ""
		if res.Recovery == "" {
			list := Backups(file)
			for _, bk := range list {
				if a, err := readLimited(bk); err == nil {
					if _, err := Parse(a); err == nil {
						res.Recovery = string(a)
						break
					}
				}
			}
		}
		if res.Recovery == "" {
			return nil, perr
		}
	}
	return res, nil
}

func readLimited(p string) ([]byte, error) {
	st, err := os.Stat(p)
	if err != nil {
		return nil, err
	}
	if st.IsDir() || st.Size() > maxFile {
		return nil, errors.New("not a readable project file (too large or a folder)")
	}
	return os.ReadFile(p)
}

// Backups lists backup files for a project, newest first.
func Backups(file string) []string {
	base := strings.TrimSuffix(filepath.Base(file), filepath.Ext(file))
	m, _ := filepath.Glob(filepath.Join(filepath.Dir(file), "Backups", "*.vproj"))
	var out []string
	for _, p := range m {
		if strings.HasPrefix(filepath.Base(p), base+"-") {
			out = append(out, p)
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(out)))
	return out
}

// Save backs up the previous version, writes the new one and clears the autosave.
func Save(file string, raw []byte) error {
	if _, err := Parse(raw); err != nil {
		return fmt.Errorf("refusing to save invalid data: %w", err)
	}
	raw = pretty(raw)
	root := filepath.Dir(file)
	if old, err := os.ReadFile(file); err == nil && !bytes.Equal(old, raw) {
		if _, perr := Parse(old); perr == nil {
			bdir := filepath.Join(root, "Backups")
			os.MkdirAll(bdir, 0o755)
			base := strings.TrimSuffix(filepath.Base(file), filepath.Ext(file))
			name := fmt.Sprintf("%s-%s.vproj", base, time.Now().Format("20060102-150405.000"))
			if err := os.WriteFile(filepath.Join(bdir, name), old, 0o644); err != nil {
				return fmt.Errorf("could not create a backup: %w", err)
			}
			if list := Backups(file); len(list) > backups {
				for _, p := range list[backups:] {
					os.Remove(p)
				}
			}
		}
	}
	if err := WriteAtomic(file, raw); err != nil {
		return err
	}
	writeSettingsCopy(root, raw)
	os.Remove(autosavePath(file))
	return nil
}

func Autosave(file string, raw []byte) error {
	if _, err := Parse(raw); err != nil {
		return err
	}
	p := autosavePath(file)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	return WriteAtomic(p, raw)
}

func DiscardRecovery(file string) { os.Remove(autosavePath(file)) }

// SaveAs copies the project (with its assets) to parent/name.
func SaveAs(oldFile, parent, name string, raw []byte) (string, error) {
	name = SafeName(name)
	if name == "" || !filepath.IsAbs(parent) {
		return "", errors.New("enter a valid name and a full folder path")
	}
	root := filepath.Join(parent, name)
	oldRoot := filepath.Dir(oldFile)
	if entries, err := os.ReadDir(root); err == nil && len(entries) > 0 {
		return "", fmt.Errorf("the folder %s already exists and is not empty", root)
	}
	if rel, err := filepath.Rel(oldRoot, root); err == nil && !strings.HasPrefix(rel, "..") {
		return "", errors.New("choose a folder outside the current project")
	}
	for _, d := range Folders {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			return "", err
		}
	}
	for _, sub := range []string{"Assets", "Source"} {
		src := filepath.Join(oldRoot, sub)
		err := filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				if p == src && errors.Is(err, fs.ErrNotExist) {
					return filepath.SkipAll
				}
				return err
			}
			rel, _ := filepath.Rel(oldRoot, p)
			if d.IsDir() {
				return os.MkdirAll(filepath.Join(root, rel), 0o755)
			}
			if !d.Type().IsRegular() {
				return nil
			}
			return copyFile(p, filepath.Join(root, rel))
		})
		if err != nil {
			return "", err
		}
	}
	file := filepath.Join(root, name+".vproj")
	return file, Save(file, raw)
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	return err
}

var KindExt = map[string]string{
	"Images": ".png .jpg .jpeg .bmp .gif",
	"Icons":  ".ico .png .jpg .jpeg .bmp .gif",
	"Fonts":  ".ttf .otf .woff .woff2",
	"Media":  ".mp4 .webm .ogv .mp3 .wav .ogg",
}

func checkKind(kind, name string) error {
	exts, ok := KindExt[kind]
	if !ok {
		return errors.New("unknown asset kind " + kind)
	}
	ext := strings.ToLower(filepath.Ext(name))
	for _, e := range strings.Fields(exts) {
		if e == ext {
			return nil
		}
	}
	return fmt.Errorf("%s is not a supported file for %s (allowed: %s)", filepath.Base(name), kind, exts)
}

// AddAsset stores data in Assets/<kind>, never overwriting a different file.
func AddAsset(root, kind, name string, data []byte) (string, error) {
	if err := checkKind(kind, name); err != nil {
		return "", err
	}
	name = SafeName(name)
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	if stem == "" {
		return "", errors.New("invalid file name")
	}
	dir := filepath.Join(root, "Assets", kind)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	cand := name
	for i := 2; ; i++ {
		old, err := os.ReadFile(filepath.Join(dir, cand))
		if errors.Is(err, fs.ErrNotExist) {
			break
		}
		if err == nil && bytes.Equal(old, data) {
			return "Assets/" + kind + "/" + cand, nil
		}
		if i > 999 {
			return "", errors.New("too many files with the same name")
		}
		cand = fmt.Sprintf("%s_%d%s", stem, i, ext)
	}
	if err := os.WriteFile(filepath.Join(dir, cand), data, 0o644); err != nil {
		return "", err
	}
	return "Assets/" + kind + "/" + cand, nil
}

// ImportAsset copies a file from anywhere on disk into the project.
func ImportAsset(root, source, kind string) (string, error) {
	if err := checkKind(kind, source); err != nil {
		return "", err
	}
	st, err := os.Stat(source)
	if err != nil {
		return "", err
	}
	if st.Size() > 512<<20 {
		return "", errors.New("asset is larger than 512 MB")
	}
	b, err := os.ReadFile(source)
	if err != nil {
		return "", err
	}
	return AddAsset(root, kind, filepath.Base(source), b)
}

// Resolve maps an "Assets/..." reference to a file inside the project, rejecting escapes.
func Resolve(root, rel string) (string, error) {
	c := filepath.ToSlash(filepath.Clean(filepath.FromSlash(rel)))
	if !strings.HasPrefix(c, "Assets/") || strings.Contains(c, "../") || strings.Contains(rel, `\`) {
		return "", errors.New("invalid asset path: " + rel)
	}
	return filepath.Join(root, filepath.FromSlash(c)), nil
}

// ListAssets returns every file below Assets as "Assets/..." paths.
func ListAssets(root string) ([]string, error) {
	out := []string{}
	base := filepath.Join(root, "Assets")
	err := filepath.WalkDir(base, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if p == base && errors.Is(err, fs.ErrNotExist) {
				return filepath.SkipAll
			}
			return err
		}
		if d.Type().IsRegular() {
			rel, _ := filepath.Rel(root, p)
			out = append(out, filepath.ToSlash(rel))
		}
		return nil
	})
	sort.Strings(out)
	return out, err
}
