// Package runtimeapp runs a user application. The builder's preview and every
// exported EXE use this same code, so they behave alike.
package runtimeapp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path"
	"time"

	"nodeforge/internal/bridge"
	"nodeforge/internal/host"
	"nodeforge/web"
)

type Config struct {
	AppJSON         []byte
	Asset           host.Asset
	AppDir, AppPath string
	Preview         bool
	Debug, Console  bool
	OnEvents        func([]json.RawMessage)
	Restart         func() error
}

type Session struct{ Server *host.Server }

// MemoryAssets serves assets from the files packed inside an exported EXE.
func MemoryAssets(files map[string][]byte) host.Asset {
	return func(rel string) (io.ReadSeeker, func(), error) {
		b, ok := files[rel]
		if !ok || len(rel) < 7 || rel[:7] != "Assets/" {
			return nil, nil, os.ErrNotExist
		}
		return bytes.NewReader(b), func() {}, nil
	}
}

func Start(cfg Config) (*Session, error) {
	if !json.Valid(cfg.AppJSON) {
		return nil, fmt.Errorf("application data is not valid")
	}
	s, err := host.New()
	if err != nil {
		return nil, err
	}
	s.Static("/runtime/", web.Runtime())
	s.Static("/shared/", web.Shared())
	s.Assets(cfg.Asset)
	s.Handle("app.load", func(json.RawMessage) (any, error) {
		return map[string]any{"app": json.RawMessage(cfg.AppJSON), "preview": cfg.Preview, "debug": cfg.Debug, "console": cfg.Console}, nil
	})
	host.Bind(s, "app.events", func(a struct {
		Events []json.RawMessage `json:"events"`
	}) (any, error) {
		if cfg.OnEvents != nil {
			cfg.OnEvents(a.Events)
		}
		return nil, nil
	})
	host.Bind(s, "app.log", func(a struct {
		Lines []string `json:"lines"`
	}) (any, error) {
		if cfg.Console {
			for _, l := range a.Lines {
				fmt.Println(l)
			}
		}
		return nil, nil
	})
	bridge.Register(s, bridge.Env{
		AppDir: cfg.AppDir, AppPath: cfg.AppPath, Restart: cfg.Restart,
		AssetFile: func(rel string) (string, func(), error) {
			rs, done, err := cfg.Asset(rel)
			if err != nil {
				return "", nil, fmt.Errorf("asset not found: %s", rel)
			}
			defer done()
			f, err := os.CreateTemp("", "nf-asset-*"+path.Ext(rel))
			if err != nil {
				return "", nil, err
			}
			_, err = io.Copy(f, rs)
			f.Close()
			if err != nil {
				os.Remove(f.Name())
				return "", nil, err
			}
			return f.Name(), func() { os.Remove(f.Name()) }, nil
		},
		Quit: func() { go func() { time.Sleep(900 * time.Millisecond); s.Stop() }() },
	})
	return &Session{Server: s}, nil
}

func (s *Session) URL() string { return s.Server.URL("/runtime/") }

// Stop asks the page to close itself, then shuts down.
func (s *Session) Stop() {
	s.Server.Emit("quit", nil)
	time.Sleep(350 * time.Millisecond)
	s.Server.Stop()
}
