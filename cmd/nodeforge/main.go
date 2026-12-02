// Command nodeforge is the NodeForge visual application builder.
package main

import (
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"nodeforge/internal/bridge"
	"nodeforge/internal/exporter"
	"nodeforge/internal/host"
	"nodeforge/internal/logx"
	"nodeforge/internal/native"
	"nodeforge/internal/project"
	"nodeforge/internal/runtimeapp"
	"nodeforge/internal/settings"
	"nodeforge/web"
	builderui "nodeforge/web/builder"
)

const appVersion = "1.0.0"

// playerStub is the Windows runtime that exported applications are made from.
// build.sh compiles cmd/player into this file before compiling the builder.
//
//go:embed stub/player.bin
var playerStub []byte

// stub returns the runtime. NODEFORGE_STUB replaces it for development tests.
func stub() ([]byte, bool, error) {
	if p := os.Getenv("NODEFORGE_STUB"); p != "" {
		b, err := os.ReadFile(p)
		return b, true, err
	}
	return playerStub, false, nil
}

func main() {
	native.Init()
	buildFile := flag.String("build", "", "build a .vproj without opening the editor")
	out := flag.String("out", "", "output folder for -build")
	debug := flag.Bool("debug", false, "make a debug build with -build")
	console := flag.Bool("console", false, "show a console window in the -build output")
	flag.Parse()

	if *buildFile != "" {
		if err := commandLineBuild(*buildFile, *out, *debug, *console); err != nil {
			fmt.Fprintln(os.Stderr, err)
			log.Println(err)
			os.Exit(1)
		}
		return
	}
	if err := runEditor(flag.Arg(0)); err != nil {
		log.Println("fatal:", err)
		native.Fatal("NodeForge", err.Error())
		os.Exit(1)
	}
}

func commandLineBuild(file, out string, debug, console bool) error {
	abs, err := filepath.Abs(file)
	if err != nil {
		return err
	}
	if out != "" {
		if out, err = filepath.Abs(out); err != nil {
			return err
		}
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return err
	}
	p, err := project.Parse(b)
	if err != nil {
		return err
	}
	s, dev, err := stub()
	if err != nil {
		return err
	}
	mode := "release"
	if debug {
		mode = "debug"
	}
	res, err := exporter.Build(exporter.Options{ProjectFile: abs, OutDir: out, ExeName: p.Settings.AppName, Mode: mode,
		Console: console, Fullscreen: p.Settings.Fullscreen}, s, dev, func(pc int, m string) { fmt.Printf("[%3d%%] %s\n", pc, m) })
	if err != nil {
		return err
	}
	fmt.Printf("Size: %d bytes\nSHA-256: %s\n", res.Size, res.SHA256)
	return nil
}

type editor struct {
	srv     *host.Server
	store   *settings.Store
	logPath string

	mu      sync.Mutex
	current string // open project file
	preview *runtimeapp.Session
	gen     int
}

func (e *editor) root() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.current == "" {
		return ""
	}
	return filepath.Dir(e.current)
}

func (e *editor) setCurrent(p string) {
	e.mu.Lock()
	e.current = p
	e.mu.Unlock()
}

// open verifies that a request refers to the project that is actually open.
func (e *editor) open(path string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if path == "" || path != e.current {
		return errors.New("that project is not open")
	}
	return nil
}

func (e *editor) stopPreview() {
	e.mu.Lock()
	p := e.preview
	e.preview = nil
	e.mu.Unlock()
	if p != nil {
		p.Stop()
	}
}

func runEditor(openFile string) error {
	dir := settings.ConfigDir()
	logPath := logx.Init(dir, "nodeforge")
	log.Println("NodeForge", appVersion, "starting on", native.OSName())
	s, err := host.New()
	if err != nil {
		return err
	}
	e := &editor{srv: s, store: settings.Open(dir), logPath: logPath}
	s.Static("/ui/", builderui.Files)
	s.Static("/shared/", web.Shared())
	s.Static("/runtime/", web.Runtime())
	s.Assets(func(rel string) (io.ReadSeeker, func(), error) { return diskAsset(e.root(), rel) })
	if openFile != "" {
		openFile, _ = filepath.Abs(openFile)
	}
	e.register(openFile)

	url := s.URL("/ui/")
	if err := host.Open(url, "editor", 1280, 820, "--start-maximized"); err != nil {
		s.Stop()
		return err
	}
	limit := 90 * time.Second
	if os.Getenv("NODEFORGE_NO_BROWSER") != "" {
		limit = 0
	}
	err = s.Wait(limit, 8*time.Second)
	e.stopPreview()
	s.Stop()
	log.Println("NodeForge closed")
	return err
}

func diskAsset(root, rel string) (io.ReadSeeker, func(), error) {
	if root == "" {
		return nil, nil, os.ErrNotExist
	}
	file, err := project.Resolve(root, rel)
	if err != nil {
		return nil, nil, err
	}
	f, err := os.Open(file)
	if err != nil {
		return nil, nil, err
	}
	if st, err := f.Stat(); err != nil || st.IsDir() {
		f.Close()
		return nil, nil, os.ErrNotExist
	}
	return f, func() { f.Close() }, nil
}

type fileArg struct {
	Path    string `json:"path"`
	Project string `json:"project"`
	Dir     string `json:"dir"`
	Name    string `json:"name"`
	Icon    string `json:"icon"`
	Kind    string `json:"kind"`
	Data    string `json:"data"`
}

func (e *editor) register(openFile string) {
	s := e.srv
	bridge.Register(s, bridge.Env{AppDir: e.store.Get().ProjectDir})

	host.Bind(s, "editor.info", func(struct{}) (any, error) {
		home, _ := os.UserHomeDir()
		_, edgeErr := host.FindBrowser()
		runtimeSize := len(playerStub)
		msg := ""
		if edgeErr != nil {
			msg = edgeErr.Error()
		}
		return map[string]any{"version": appVersion, "os": native.OSName(), "go": runtime.Version(), "home": home,
			"log": e.logPath, "open": openFile, "runtimeSize": runtimeSize, "browserProblem": msg, "sep": string(filepath.Separator)}, nil
	})
	host.Bind(s, "settings.get", func(struct{}) (any, error) { return e.store.Get(), nil })
	host.Bind(s, "settings.set", func(v settings.Settings) (any, error) {
		if err := e.store.Set(v); err != nil {
			return nil, err
		}
		return e.store.Get(), nil
	})
	host.Bind(s, "recent.remove", func(a fileArg) (any, error) { e.store.RemoveRecent(a.Path); return e.store.Get(), nil })

	loaded := func(file string, res any) (any, error) {
		e.stopPreview()
		e.setCurrent(file)
		e.store.AddRecent(strings.TrimSuffix(filepath.Base(file), filepath.Ext(file)), file)
		return res, nil
	}
	host.Bind(s, "project.create", func(a fileArg) (any, error) {
		file, text, err := project.Create(a.Dir, a.Name, []byte(a.Project), a.Icon)
		if err != nil {
			return nil, err
		}
		return loaded(file, &project.LoadResult{Path: file, Text: string(text)})
	})
	host.Bind(s, "project.load", func(a fileArg) (any, error) {
		file, err := filepath.Abs(a.Path)
		if err != nil {
			return nil, err
		}
		res, err := project.Load(file)
		if err != nil {
			return nil, err
		}
		return loaded(file, res)
	})
	host.Bind(s, "project.close", func(struct{}) (any, error) {
		e.stopPreview()
		e.setCurrent("")
		return nil, nil
	})
	host.Bind(s, "project.save", func(a fileArg) (any, error) {
		if err := e.open(a.Path); err != nil {
			return nil, err
		}
		return nil, project.Save(a.Path, []byte(a.Project))
	})
	host.Bind(s, "project.saveAs", func(a fileArg) (any, error) {
		if err := e.open(a.Path); err != nil {
			return nil, err
		}
		file, err := project.SaveAs(a.Path, a.Dir, a.Name, []byte(a.Project))
		if err != nil {
			return nil, err
		}
		loaded(file, nil)
		return file, nil
	})
	host.Bind(s, "project.autosave", func(a fileArg) (any, error) {
		if err := e.open(a.Path); err != nil {
			return nil, err
		}
		return nil, project.Autosave(a.Path, []byte(a.Project))
	})
	host.Bind(s, "project.discardRecovery", func(a fileArg) (any, error) {
		if err := e.open(a.Path); err != nil {
			return nil, err
		}
		project.DiscardRecovery(a.Path)
		return nil, nil
	})
	host.Bind(s, "project.backups", func(a fileArg) (any, error) { return project.Backups(a.Path), nil })
	host.Bind(s, "project.readBackup", func(a fileArg) (any, error) {
		for _, b := range project.Backups(e.currentFile()) {
			if b == a.Path {
				data, err := os.ReadFile(b)
				if err != nil {
					return nil, err
				}
				if _, err := project.Parse(data); err != nil {
					return nil, err
				}
				return string(data), nil
			}
		}
		return nil, errors.New("that is not a backup of the open project")
	})

	needRoot := func() (string, error) {
		if r := e.root(); r != "" {
			return r, nil
		}
		return "", errors.New("no project is open")
	}
	host.Bind(s, "assets.list", func(struct{}) (any, error) {
		r, err := needRoot()
		if err != nil {
			return nil, err
		}
		return project.ListAssets(r)
	})
	host.Bind(s, "assets.import", func(a fileArg) (any, error) {
		r, err := needRoot()
		if err != nil {
			return nil, err
		}
		return project.ImportAsset(r, a.Path, a.Kind)
	})
	host.Bind(s, "assets.upload", func(a fileArg) (any, error) {
		r, err := needRoot()
		if err != nil {
			return nil, err
		}
		b, err := base64.StdEncoding.DecodeString(a.Data)
		if err != nil {
			return nil, errors.New("upload is damaged")
		}
		return project.AddAsset(r, a.Kind, a.Name, b)
	})
	host.Bind(s, "assets.delete", func(a fileArg) (any, error) {
		r, err := needRoot()
		if err != nil {
			return nil, err
		}
		file, err := project.Resolve(r, a.Path)
		if err != nil {
			return nil, err
		}
		return nil, os.Remove(file)
	})
	host.Bind(s, "shell.reveal", func(a fileArg) (any, error) {
		if _, err := os.Stat(a.Path); err != nil {
			// A default folder may not exist yet.
			if a.Kind != "folder" {
				return nil, err
			}
			if err := os.MkdirAll(a.Path, 0o755); err != nil {
				return nil, err
			}
		}
		return nil, native.Reveal(a.Path)
	})

	host.Bind(s, "preview.start", func(a fileArg) (any, error) {
		if err := e.open(a.Path); err != nil {
			return nil, err
		}
		return e.startPreview(a.Project)
	})
	host.Bind(s, "preview.stop", func(struct{}) (any, error) { e.stopPreview(); return nil, nil })
	host.Bind(s, "build.start", func(o exporter.Options) (any, error) {
		if err := e.open(o.ProjectFile); err != nil {
			return nil, err
		}
		data, dev, err := stub()
		if err != nil {
			return nil, err
		}
		res, err := exporter.Build(o, data, dev, func(pc int, m string) {
			log.Printf("build %d%% %s", pc, m)
			s.Emit("build", map[string]any{"percent": pc, "message": m})
		})
		if err != nil {
			s.Emit("build", map[string]any{"percent": -1, "message": err.Error()})
			return nil, err
		}
		return res, nil
	})
	host.Bind(s, "editor.quit", func(struct{}) (any, error) {
		go func() { e.stopPreview(); time.Sleep(500 * time.Millisecond); s.Stop() }()
		return nil, nil
	})
}

func (e *editor) currentFile() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.current
}

// startPreview runs the unsaved project in its own window using the exported runtime code.
func (e *editor) startPreview(text string) (any, error) {
	p, err := project.Parse([]byte(text))
	if err != nil {
		return nil, err
	}
	if issues := append(p.CheckIDs(), p.CheckGraphs()...); len(issues) > 0 {
		return nil, errors.New(strings.Join(issues, "\n"))
	}
	e.stopPreview()
	file := e.currentFile()
	root := filepath.Dir(file)
	e.mu.Lock()
	e.gen++
	gen := e.gen
	e.mu.Unlock()
	session, err := runtimeapp.Start(runtimeapp.Config{
		AppJSON: []byte(text), Preview: true, Debug: true, AppDir: root, AppPath: file,
		Asset:    func(rel string) (io.ReadSeeker, func(), error) { return diskAsset(root, rel) },
		OnEvents: func(ev []json.RawMessage) { e.srv.Emit("preview", map[string]any{"gen": gen, "events": ev}) },
		Restart: func() error {
			go e.srv.Emit("previewRestart", gen)
			return nil
		},
	})
	if err != nil {
		return nil, err
	}
	if err := host.Open(session.URL(), "preview", p.Settings.Width+16, p.Settings.Height+39); err != nil {
		session.Server.Stop()
		return nil, err
	}
	e.mu.Lock()
	e.preview = session
	e.mu.Unlock()
	go func() {
		limit := 90 * time.Second
		if os.Getenv("NODEFORGE_NO_BROWSER") != "" {
			limit = 0
		}
		err := session.Server.Wait(limit, 2500*time.Millisecond)
		session.Server.Stop()
		e.mu.Lock()
		if e.preview == session {
			e.preview = nil
		}
		e.mu.Unlock()
		msg := ""
		if err != nil {
			msg = err.Error()
		}
		e.srv.Emit("previewStopped", map[string]any{"gen": gen, "error": msg})
	}()
	return map[string]any{"url": session.URL(), "gen": gen}, nil
}
