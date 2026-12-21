//go:build !js

// File/socket/stdin document sources are native-only: they depend on os.Stat,
// net.Listen("unix", ...), and long-lived reader goroutines that have no
// meaningful equivalent under GOOS=js/GOARCH=wasm (there is no filesystem,
// unix socket, or stdin to poll in a browser). Browser hosts push documents
// into the tui.Model directly via InputMsg instead of using any of these.
package tui

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"

	tea "charm.land/bubbletea/v2"
)

type docLimitReader struct {
	r         io.Reader
	remaining int64
	exceeded  bool
}

func (l *docLimitReader) Read(p []byte) (int, error) {
	if l.remaining <= 0 {
		l.exceeded = true
		return 0, ErrDocumentTooLarge
	}
	if int64(len(p)) > l.remaining {
		p = p[:l.remaining]
	}
	n, err := l.r.Read(p)
	l.remaining -= int64(n)
	return n, err
}

// ReadStream decodes a sequence of JSON documents (NDJSON or pretty-printed,
// json.Decoder handles both) up to [MaxDocumentBytes] per document and sends
// each as an InputMsg. Returns on EOF, decode/size error, or ctx cancellation
// (via the reader being closed by its owner).
func ReadStream(ctx context.Context, r io.Reader, source string, send func(tea.Msg)) {
	readStreamLimit(ctx, r, source, MaxDocumentBytes, send)
}

func readStreamLimit(ctx context.Context, r io.Reader, source string, maxBytes int64, send func(tea.Msg)) {
	lr := &docLimitReader{r: r}
	dec := json.NewDecoder(lr)
	slack := min(maxBytes, 64<<10)
	for {
		lr.remaining = maxBytes + slack
		lr.exceeded = false
		var raw json.RawMessage
		err := dec.Decode(&raw)
		if err != nil {
			if lr.exceeded || errors.Is(err, ErrDocumentTooLarge) {
				if ctx.Err() == nil {
					send(SourceErrMsg{Err: fmt.Errorf("%w: %s exceeds %d bytes", ErrDocumentTooLarge, source, maxBytes)})
				}
				return
			}
			if !errors.Is(err, io.EOF) && ctx.Err() == nil {
				send(SourceErrMsg{Err: err})
			}
			return
		}
		if int64(len(raw)) > maxBytes {
			if ctx.Err() == nil {
				send(SourceErrMsg{Err: fmt.Errorf("%w: %s is %d bytes (limit %d)", ErrDocumentTooLarge, source, len(raw), maxBytes)})
			}
			return
		}
		select {
		case <-ctx.Done():
			return
		default:
		}
		send(InputMsg{Raw: raw, Source: source})
	}
}

// WatchFile polls path every interval and sends the file's content (up to
// [MaxDocumentBytes]) whenever its mtime or size changes (including the
// initial read). Missing files are tolerated (the file may appear later or be
// mid-rewrite).
func WatchFile(ctx context.Context, path string, interval time.Duration, send func(tea.Msg)) {
	watchFileLimit(ctx, path, interval, MaxDocumentBytes, send)
}

func readCappedFile(path string, maxBytes int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > maxBytes {
		return nil, fmt.Errorf("%w: file %s exceeds %d bytes", ErrDocumentTooLarge, path, maxBytes)
	}
	return b, nil
}

func watchFileLimit(ctx context.Context, path string, interval time.Duration, maxBytes int64, send func(tea.Msg)) {
	var lastMod time.Time
	var lastSize int64
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for {
		if st, err := os.Stat(path); err == nil {
			if !st.ModTime().Equal(lastMod) || st.Size() != lastSize {
				lastMod, lastSize = st.ModTime(), st.Size()
				if st.Size() > maxBytes {
					send(SourceErrMsg{Err: fmt.Errorf("%w: file %s is %d bytes (limit %d)", ErrDocumentTooLarge, path, st.Size(), maxBytes)})
				} else if b, err := readCappedFile(path, maxBytes); errors.Is(err, ErrDocumentTooLarge) {
					send(SourceErrMsg{Err: err})
				} else if err == nil && len(b) > 0 {
					send(InputMsg{Raw: b, Source: "file:" + path})
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// dirIsPrivate reports whether dir or any of its resolved ancestors denies
// all group and other access (0700 or stricter), preventing other non-root
// local users from traversing into dir during bind.
func dirIsPrivate(dir string) bool {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return false
	}
	if real, err := filepath.EvalSymlinks(abs); err == nil {
		abs = real
	}
	for {
		if st, err := os.Stat(abs); err == nil && st.Mode().Perm()&0o077 == 0 {
			return true
		}
		parent := filepath.Dir(abs)
		if parent == abs {
			return false
		}
		abs = parent
	}
}

// listenUnixSecure creates an owner-only (0600) unix socket at path while
// refusing to delete any non-socket path. When path's parent directory is
// traversable by other users (e.g. /tmp), the socket is bound and chmodded
// inside a private 0700 staging directory before being atomically renamed into
// place so no other local user can connect before 0600 takes effect. When the
// parent directory (or an ancestor) is already owner-only (e.g. t.TempDir() or
// $XDG_RUNTIME_DIR), binding directly is safe and avoids extending long paths
// past sun_path limits.
func listenUnixSecure(path string) (net.Listener, os.FileInfo, bool, error) {
	if st, err := os.Lstat(path); err == nil {
		if st.Mode()&os.ModeSocket == 0 {
			return nil, nil, false, fmt.Errorf("refusing to remove non-socket path %q", path)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, nil, false, err
	}

	dir := filepath.Dir(path)
	dirInfo, err := os.Stat(dir)
	if err != nil {
		return nil, nil, false, err
	}
	if !dirInfo.IsDir() {
		return nil, nil, false, fmt.Errorf("socket parent %q is not a directory", dir)
	}

	if dirIsPrivate(dir) {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, nil, false, err
		}
		ln, err := net.Listen("unix", path)
		if err != nil {
			return nil, nil, false, err
		}
		if err := os.Chmod(path, 0o600); err != nil {
			_ = ln.Close()
			_ = os.Remove(path)
			return nil, nil, false, err
		}
		return ln, nil, false, nil
	}

	tmpDir, err := os.MkdirTemp(dir, ".flint-*")
	if err != nil {
		return nil, nil, false, err
	}
	cleanupDir := true
	defer func() {
		if cleanupDir {
			_ = os.RemoveAll(tmpDir)
		}
	}()
	tmpSock := filepath.Join(tmpDir, "s")
	ln, err := net.Listen("unix", tmpSock)
	if err != nil {
		return nil, nil, false, err
	}
	if ul, ok := ln.(*net.UnixListener); ok {
		ul.SetUnlinkOnClose(false)
	}
	if err := os.Chmod(tmpSock, 0o600); err != nil {
		_ = ln.Close()
		return nil, nil, false, err
	}
	sockInfo, err := os.Lstat(tmpSock)
	if err != nil {
		_ = ln.Close()
		return nil, nil, false, err
	}
	if err := os.Rename(tmpSock, path); err != nil {
		_ = ln.Close()
		return nil, nil, false, err
	}
	_ = os.Remove(tmpDir)
	cleanupDir = false
	return ln, sockInfo, true, nil
}

// ListenSocket creates an owner-only (0600) unix socket at path (removing an
// existing stale socket, while refusing to delete any regular file, symlink,
// or directory) and serves each connection as a document stream. Returns an
// error only if the initial listen fails; per-connection errors go to send as
// SourceErrMsg.
func ListenSocket(ctx context.Context, path string, send func(tea.Msg)) error {
	ln, ownedStat, staged, err := listenUnixSecure(path)
	if err != nil {
		return err
	}
	var mu sync.Mutex
	conns := map[net.Conn]struct{}{}
	go func() {
		<-ctx.Done()
		ln.Close()
		if staged && ownedStat != nil {
			if cur, err := os.Lstat(path); err == nil && os.SameFile(cur, ownedStat) {
				_ = os.Remove(path)
			}
		}
		mu.Lock()
		defer mu.Unlock()
		for c := range conns {
			c.Close()
		}
		conns = make(map[net.Conn]struct{})
	}()
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				if ctx.Err() == nil {
					send(SourceErrMsg{Err: err})
				}
				return
			}
			mu.Lock()
			conns[conn] = struct{}{}
			mu.Unlock()
			go func(c net.Conn) {
				defer func() {
					mu.Lock()
					delete(conns, c)
					mu.Unlock()
					c.Close()
				}()
				ReadStream(ctx, c, "socket:"+path, send)
			}(conn)
		}
	}()
	return nil
}
