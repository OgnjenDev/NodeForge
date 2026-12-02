// Command player is the native runtime inside every exported application.
// It reads the project packed at the end of its own file and runs it.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"nodeforge/internal/host"
	"nodeforge/internal/logx"
	"nodeforge/internal/native"
	"nodeforge/internal/payload"
	"nodeforge/internal/project"
	"nodeforge/internal/runtimeapp"
)

func main() {
	native.Init()
	if err := run(); err != nil {
		log.Println("fatal:", err)
		native.Fatal("Application error", err.Error())
		os.Exit(1)
	}
}

func run() error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	files, err := payload.Read(self)
	if err != nil {
		return err
	}
	appJSON := files["app.json"]
	var info struct {
		Settings project.Settings `json:"settings"`
		Runtime  struct {
			Mode    string `json:"mode"`
			Console bool   `json:"console"`
		} `json:"runtime"`
	}
	if err := json.Unmarshal(appJSON, &info); err != nil {
		return fmt.Errorf("application data is damaged: %w", err)
	}
	name := project.SafeName(info.Settings.AppName)
	if name == "" {
		name = "App"
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		cache = os.TempDir()
	}
	logx.Init(filepath.Join(cache, "NodeForge", "logs"), "app-"+name)

	var session *runtimeapp.Session
	restart := func() error {
		cmd := exec.Command(self, os.Args[1:]...)
		if err := cmd.Start(); err != nil {
			return err
		}
		go func() { time.Sleep(200 * time.Millisecond); session.Stop() }()
		return nil
	}
	session, err = runtimeapp.Start(runtimeapp.Config{
		AppJSON: appJSON, Asset: runtimeapp.MemoryAssets(files),
		AppDir: filepath.Dir(self), AppPath: self,
		Debug: info.Runtime.Mode == "debug", Console: info.Runtime.Console, Restart: restart,
		OnEvents: func(events []json.RawMessage) {
			for _, e := range events {
				var ev struct{ Level, Text string }
				if json.Unmarshal(e, &ev) == nil && ev.Level == "error" {
					log.Println("app error:", ev.Text)
				}
			}
		},
	})
	if err != nil {
		return err
	}
	if info.Runtime.Console {
		fmt.Printf("%s - console window. Closing the application window ends the program.\n", info.Settings.AppName)
	}
	var extra []string
	if info.Settings.Fullscreen {
		extra = append(extra, "--start-fullscreen")
	}
	if err := host.Open(session.URL(), "app-"+name, info.Settings.Width+16, info.Settings.Height+39, extra...); err != nil {
		session.Server.Stop()
		return err
	}
	err = session.Server.Wait(startLimit(), 4*time.Second)
	session.Server.Stop()
	return err
}

func startLimit() time.Duration {
	if os.Getenv("NODEFORGE_NO_BROWSER") != "" {
		return 10 * time.Minute
	}
	return 90 * time.Second
}
