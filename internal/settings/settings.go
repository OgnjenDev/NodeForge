// Package settings stores builder preferences and the recent project list.
package settings

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type Recent struct {
	Name   string `json:"name"`
	Path   string `json:"path"`
	Opened string `json:"opened"`
	Exists bool   `json:"exists"`
}

type Settings struct {
	Theme             string   `json:"theme"`
	AutosaveSeconds   int      `json:"autosaveSeconds"`
	ProjectDir        string   `json:"projectDir"`
	BuildDir          string   `json:"buildDir"`
	NodeSnap          bool     `json:"nodeSnap"`
	NodeGridSize      int      `json:"nodeGridSize"`
	WireStyle         string   `json:"wireStyle"`
	InlineWidgets     bool     `json:"inlineWidgets"`
	GridSnap          bool     `json:"gridSnap"`
	ShowGrid          bool     `json:"showGrid"`
	GridSize          int      `json:"gridSize"`
	CanvasZoom        float64  `json:"canvasZoom"`
	ShowSplash        bool     `json:"showSplash"`
	ConfirmDelete     bool     `json:"confirmDelete"`
	RevealAfterBuild  bool     `json:"revealAfterBuild"`
	ReopenLastProject bool     `json:"reopenLastProject"`
	Recent            []Recent `json:"recent"`
}

type Store struct {
	mu   sync.Mutex
	Dir  string
	data Settings
}

// ConfigDir is the per-user folder for settings and logs. NODEFORGE_HOME overrides it.
func ConfigDir() string {
	if d := os.Getenv("NODEFORGE_HOME"); d != "" {
		return d
	}
	d, err := os.UserConfigDir()
	if err != nil {
		d = os.TempDir()
	}
	return filepath.Join(d, "NodeForge")
}

func defaults() Settings {
	home, _ := os.UserHomeDir()
	docs := filepath.Join(home, "Documents")
	if _, err := os.Stat(docs); err != nil {
		docs = home
	}
	return Settings{Theme: "win98", AutosaveSeconds: 60, ProjectDir: filepath.Join(docs, "NodeForge Projects"),
		NodeSnap: true, NodeGridSize: 16, WireStyle: "curve", InlineWidgets: true, GridSnap: true, ShowGrid: true,
		GridSize: 8, CanvasZoom: 1, ShowSplash: true, RevealAfterBuild: true}
}

func Open(dir string) *Store {
	s := &Store{Dir: dir, data: defaults()}
	if b, err := os.ReadFile(s.file()); err == nil {
		d := defaults()
		if json.Unmarshal(b, &d) == nil {
			s.data = d
		}
	}
	return s
}

func (s *Store) file() string { return filepath.Join(s.Dir, "settings.json") }

func (s *Store) Get() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.data
	d.Recent = append([]Recent{}, s.data.Recent...)
	for i := range d.Recent {
		_, err := os.Stat(d.Recent[i].Path)
		d.Recent[i].Exists = err == nil
	}
	return d
}

// Set replaces the preferences but keeps the recent list.
func (s *Store) Set(n Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	n.Recent = s.data.Recent
	if n.AutosaveSeconds != 0 && n.AutosaveSeconds < 10 {
		n.AutosaveSeconds = 10
	}
	if n.GridSize < 2 || n.GridSize > 100 {
		n.GridSize = 8
	}
	if n.NodeGridSize < 2 || n.NodeGridSize > 100 {
		n.NodeGridSize = 16
	}
	if n.CanvasZoom < 0.25 || n.CanvasZoom > 3 {
		n.CanvasZoom = 1
	}
	s.data = n
	return s.write()
}

func (s *Store) write() error {
	if err := os.MkdirAll(s.Dir, 0o755); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(s.data, "", "  ")
	tmp := s.file() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.file())
}

func (s *Store) AddRecent(name, path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []Recent{{Name: name, Path: path, Opened: time.Now().Format("2006-01-02 15:04")}}
	for _, r := range s.data.Recent {
		if !strings.EqualFold(r.Path, path) && len(list) < 12 {
			list = append(list, r)
		}
	}
	s.data.Recent = list
	s.write()
}

func (s *Store) RemoveRecent(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var list []Recent
	for _, r := range s.data.Recent {
		if r.Path != path {
			list = append(list, r)
		}
	}
	s.data.Recent = list
	s.write()
}
