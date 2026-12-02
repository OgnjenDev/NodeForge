// Package host serves an application page on the loopback interface, pushes events
// to it, and opens it in a Microsoft Edge application window.
package host

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

type RPC func(args json.RawMessage) (any, error)

type Server struct {
	Token string
	addr  string
	mux   *http.ServeMux
	srv   *http.Server

	mu      sync.Mutex
	rpc     map[string]RPC
	clients map[chan []byte]bool
	ever    bool
	lastOut time.Time
	quit    chan struct{}
	once    sync.Once
}

// types is explicit because the Windows registry can map .js to a type browsers refuse.
var types = map[string]string{".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
	".jpeg": "image/jpeg", ".gif": "image/gif", ".bmp": "image/bmp", ".ico": "image/x-icon", ".ttf": "font/ttf",
	".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".mp4": "video/mp4", ".webm": "video/webm",
	".ogv": "video/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".json": "application/json"}

func ContentType(name string) string {
	if t, ok := types[strings.ToLower(path.Ext(filepath.ToSlash(name)))]; ok {
		return t
	}
	return "application/octet-stream"
}

func New() (*Server, error) {
	var b [24]byte
	if _, err := rand.Read(b[:]); err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("cannot open a local port: %w", err)
	}
	s := &Server{Token: hex.EncodeToString(b[:]), addr: ln.Addr().String(), mux: http.NewServeMux(),
		rpc: map[string]RPC{}, clients: map[chan []byte]bool{}, quit: make(chan struct{})}
	s.mux.HandleFunc("/api/", s.handleRPC)
	s.mux.HandleFunc("/events", s.handleEvents)
	s.srv = &http.Server{Handler: s.guard(s.mux), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := s.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Println("server:", err)
		}
	}()
	return s, nil
}

// guard rejects requests that did not address the loopback server by its exact
// address, which blocks DNS rebinding.
func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != s.addr {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) authorized(token string) bool {
	return subtle.ConstantTimeCompare([]byte(token), []byte(s.Token)) == 1
}

func (s *Server) URL(page string) string { return "http://" + s.addr + page + "?k=" + s.Token }

// Static serves an embedded folder below prefix.
func (s *Server) Static(prefix string, files fs.FS) {
	s.mux.HandleFunc(prefix, func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, prefix)
		if name == "" {
			name = "index.html"
		}
		b, err := fs.ReadFile(files, name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", ContentType(name))
		w.Write(b)
	})
}

// Asset describes one file served from the project or the packed application.
type Asset func(rel string) (io.ReadSeeker, func(), error)

// Assets serves /asset/<token>/<path> with range support (needed for video).
func (s *Server) Assets(open Asset) {
	s.mux.HandleFunc("/asset/", func(w http.ResponseWriter, r *http.Request) {
		token, rel, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, "/asset/"), "/")
		if !ok || !s.authorized(token) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		rs, done, err := open(rel)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer done()
		w.Header().Set("Content-Type", ContentType(rel))
		w.Header().Set("Content-Security-Policy", "sandbox")
		http.ServeContent(w, r, "", time.Time{}, rs)
	})
}

func (s *Server) Handle(name string, fn RPC) {
	s.mu.Lock()
	s.rpc[name] = fn
	s.mu.Unlock()
}

// Bind registers a handler with a typed argument structure.
func Bind[T any](s *Server, name string, fn func(T) (any, error)) {
	s.Handle(name, func(raw json.RawMessage) (any, error) {
		var v T
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &v); err != nil {
				return nil, fmt.Errorf("bad request: %w", err)
			}
		}
		return fn(v)
	})
}

func (s *Server) handleRPC(w http.ResponseWriter, r *http.Request) {
	token := r.Header.Get("X-NF-Token")
	if token == "" {
		token = r.URL.Query().Get("k")
	}
	if r.Method != http.MethodPost || !s.authorized(token) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/api/")
	s.mu.Lock()
	fn := s.rpc[name]
	s.mu.Unlock()
	reply := func(v any) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	}
	if fn == nil {
		reply(map[string]any{"error": "unknown request " + name})
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 200<<20))
	if err != nil {
		reply(map[string]any{"error": "request is too large"})
		return
	}
	var result any
	func() {
		defer func() {
			if p := recover(); p != nil {
				log.Printf("panic in %s: %v", name, p)
				err = fmt.Errorf("internal error in %s: %v", name, p)
			}
		}()
		result, err = fn(body)
	}()
	if err != nil {
		log.Printf("%s: %v", name, err)
		reply(map[string]any{"error": err.Error()})
		return
	}
	reply(map[string]any{"result": result})
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	f, ok := w.(http.Flusher)
	if !ok || !s.authorized(r.URL.Query().Get("k")) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	ch := make(chan []byte, 2048)
	s.mu.Lock()
	s.clients[ch] = true
	s.ever = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.clients, ch)
		s.lastOut = time.Now()
		s.mu.Unlock()
	}()
	w.Header().Set("Content-Type", "text/event-stream")
	io.WriteString(w, "retry: 700\n\n")
	f.Flush()
	tick := time.NewTicker(10 * time.Second)
	defer tick.Stop()
	for {
		select {
		case msg := <-ch:
			fmt.Fprintf(w, "data: %s\n\n", msg)
		case <-tick.C:
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
		case <-r.Context().Done():
			return
		case <-s.quit:
			return
		}
		f.Flush()
	}
}

// Emit sends an event to every connected page.
func (s *Server) Emit(kind string, data any) {
	b, err := json.Marshal(map[string]any{"type": kind, "data": data})
	if err != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for ch := range s.clients {
		select {
		case ch <- b:
		default:
		}
	}
}

// Wait blocks until Stop is called or the page has gone away. A reload reconnects
// within the grace period. startLimit bounds how long to wait for the first page.
func (s *Server) Wait(startLimit, grace time.Duration) error {
	start := time.Now()
	t := time.NewTicker(250 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-s.quit:
			return nil
		case <-t.C:
		}
		s.mu.Lock()
		n, ever, last := len(s.clients), s.ever, s.lastOut
		s.mu.Unlock()
		if !ever && startLimit > 0 && time.Since(start) > startLimit {
			return errors.New("the application window did not connect")
		}
		if ever && n == 0 && time.Since(last) > grace {
			return nil
		}
	}
}

// Stop ends Wait and shuts the server down after pending requests finish.
func (s *Server) Stop() {
	s.once.Do(func() {
		close(s.quit)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if s.srv.Shutdown(ctx) != nil {
			s.srv.Close()
		}
	})
}

// FindBrowser locates Microsoft Edge (or another Chromium browser as a fallback).
// NODEFORGE_BROWSER overrides the search.
func FindBrowser() (string, error) {
	if p := os.Getenv("NODEFORGE_BROWSER"); p != "" {
		return p, nil
	}
	var candidates []string
	if runtime.GOOS == "windows" {
		roots := []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LocalAppData")}
		for _, rel := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`,
			`BraveSoftware\Brave-Browser\Application\brave.exe`} {
			for _, root := range roots {
				if root != "" {
					candidates = append(candidates, filepath.Join(root, rel))
				}
			}
		}
	} else {
		for _, n := range []string{"microsoft-edge", "chromium", "chromium-browser", "google-chrome"} {
			if p, err := exec.LookPath(n); err == nil {
				candidates = append(candidates, p)
			}
		}
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c, nil
		}
	}
	return "", errors.New("Microsoft Edge was not found.\n\nNodeForge and the applications it builds use Microsoft Edge, which is part of Windows 10 and 11, to draw their windows. Install or repair Edge and try again.")
}

// ProfileDir is a private browser profile so the app never touches the user's own.
func ProfileDir(name string) string {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	return filepath.Join(base, "NodeForge", "profiles", name)
}

// Open shows url in an application window. With NODEFORGE_NO_BROWSER set it only
// prints the address (used by automated tests).
func Open(url, profile string, width, height int, extra ...string) error {
	if os.Getenv("NODEFORGE_NO_BROWSER") != "" {
		fmt.Println("NODEFORGE_URL " + url)
		return nil
	}
	exe, err := FindBrowser()
	if err != nil {
		return err
	}
	dir := ProfileDir(profile)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	args := []string{"--app=" + url, "--user-data-dir=" + dir, "--no-first-run", "--no-default-browser-check",
		fmt.Sprintf("--window-size=%d,%d", width, height), "--autoplay-policy=no-user-gesture-required",
		"--disable-sync", "--disable-extensions", "--disable-background-mode",
		"--disable-features=Translate,msEdgeSidebarV2,msUndersideButton"}
	cmd := exec.Command(exe, append(args, extra...)...)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("could not start the browser: %w", err)
	}
	go cmd.Wait()
	return nil
}
