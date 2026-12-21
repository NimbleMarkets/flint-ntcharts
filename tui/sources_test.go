package tui

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"
)

func collector() (func(tea.Msg), chan tea.Msg) {
	ch := make(chan tea.Msg, 16)
	return func(m tea.Msg) { ch <- m }, ch
}

func waitInput(t *testing.T, ch chan tea.Msg) InputMsg {
	t.Helper()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case m := <-ch:
			if im, ok := m.(InputMsg); ok {
				return im
			}
		case <-deadline:
			t.Fatal("timed out waiting for InputMsg")
		}
	}
}

func TestReadStreamMultipleDocs(t *testing.T) {
	send, ch := collector()
	r := strings.NewReader(`{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"a","values":[{"y":1}]}]}}
{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"b","values":[{"y":2}]}]}}`)
	go ReadStream(context.Background(), r, "stdin", send)
	first := waitInput(t, ch)
	if !strings.Contains(string(first.Raw), `"a"`) {
		t.Fatalf("first doc wrong: %s", first.Raw)
	}
	second := waitInput(t, ch)
	if !strings.Contains(string(second.Raw), `"b"`) {
		t.Fatalf("second doc wrong: %s", second.Raw)
	}
}

func TestReadStreamPrettyPrintedDoc(t *testing.T) {
	send, ch := collector()
	r := strings.NewReader("{\n  \"type\": \"bar\",\n  \"width\": 10,\n  \"height\": 5,\n  \"data\": {\"series\": [{\"name\": \"a\", \"values\": [{\"y\": 1}]}]}\n}\n")
	go ReadStream(context.Background(), r, "stdin", send)
	got := waitInput(t, ch)
	if !strings.Contains(string(got.Raw), `"bar"`) {
		t.Fatalf("pretty doc not decoded: %s", got.Raw)
	}
}

func TestWatchFileDetectsChange(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "chart.json")
	if err := os.WriteFile(path, []byte(`{"v":1}`), 0o644); err != nil {
		t.Fatal(err)
	}
	send, ch := collector()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go WatchFile(ctx, path, 20*time.Millisecond, send)
	first := waitInput(t, ch)
	if !strings.Contains(string(first.Raw), `"v":1`) {
		t.Fatalf("initial read wrong: %s", first.Raw)
	}
	// mtime granularity: rewrite with different content and a nudge
	time.Sleep(30 * time.Millisecond)
	if err := os.WriteFile(path, []byte(`{"v":2}`), 0o644); err != nil {
		t.Fatal(err)
	}
	second := waitInput(t, ch)
	if !strings.Contains(string(second.Raw), `"v":2`) {
		t.Fatalf("change not detected: %s", second.Raw)
	}
}

func TestListenSocketDeliversDocs(t *testing.T) {
	dir := t.TempDir()
	sock := filepath.Join(dir, "flint.sock")
	send, ch := collector()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := ListenSocket(ctx, sock, send); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Lstat(sock); err != nil {
		t.Fatal(err)
	} else if got := st.Mode().Perm(); got != 0o600 {
		t.Fatalf("socket mode = %#o, want 0600", got)
	}
	conn, err := net.Dial("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Write([]byte(`{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"s","values":[{"y":9}]}]}}` + "\n")); err != nil {
		t.Fatal(err)
	}
	conn.Close()
	got := waitInput(t, ch)
	if got.Source == "" || !strings.Contains(string(got.Raw), `"s"`) {
		t.Fatalf("socket doc wrong: source=%q raw=%s", got.Source, got.Raw)
	}
}

func TestListenSocketClosesConnsOnCancel(t *testing.T) {
	// Use a very short path to avoid macOS unix socket path limit (103 bytes)
	sock := "/tmp/flint_test_" + t.Name() + ".sock"
	defer os.Remove(sock)
	send, _ := collector()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := ListenSocket(ctx, sock, send); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Lstat(sock); err != nil {
		t.Fatal(err)
	} else if got := st.Mode().Perm(); got != 0o600 {
		t.Fatalf("socket mode = %#o, want 0600", got)
	}
	time.Sleep(10 * time.Millisecond) // allow listener to start
	conn, err := net.Dial("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	// hold the connection open with no data, then cancel: the server side
	// must close it, which we observe as EOF/err on a read from our end
	cancel()
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	buf := make([]byte, 1)
	if _, err := conn.Read(buf); err == nil {
		t.Fatal("server did not close the connection on ctx cancellation")
	} else if ne, ok := err.(net.Error); ok && ne.Timeout() {
		t.Fatal("timed out: connection still open after cancel — goroutine leak")
	}
}

func TestListenSocketRefusesToRemoveNonSocket(t *testing.T) {
	dir := t.TempDir()
	regular := filepath.Join(dir, "chart.json")
	const body = `{"keep":"me"}`
	if err := os.WriteFile(regular, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	send, _ := collector()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	err := ListenSocket(ctx, regular, send)
	if err == nil || !strings.Contains(err.Error(), "non-socket") {
		t.Fatalf("ListenSocket(%q) = %v, want non-socket refusal", regular, err)
	}
	got, rerr := os.ReadFile(regular)
	if rerr != nil || string(got) != body {
		t.Fatalf("existing regular file modified or removed: got=%q err=%v", got, rerr)
	}
	if err := ListenSocket(ctx, dir, send); err == nil {
		t.Fatalf("ListenSocket(%q) succeeded on directory", dir)
	}
}

func TestListenSocketReplacesStaleSocket(t *testing.T) {
	sock := "/tmp/flint_test_" + t.Name() + ".sock"
	defer os.Remove(sock)
	_ = os.Remove(sock)

	// Create a unix socket and close the underlying fd's unlink behavior off so a stale socket node remains on disk.
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	ln.(*net.UnixListener).SetUnlinkOnClose(false)
	if err := ln.Close(); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Lstat(sock); err != nil || st.Mode()&os.ModeSocket == 0 {
		t.Fatalf("expected stale socket node at %s: st=%v err=%v", sock, st, err)
	}

	send, ch := collector()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := ListenSocket(ctx, sock, send); err != nil {
		t.Fatalf("ListenSocket on stale socket: %v", err)
	}
	if st, err := os.Lstat(sock); err != nil {
		t.Fatal(err)
	} else if got := st.Mode().Perm(); got != 0o600 {
		t.Fatalf("replaced socket mode = %#o, want 0600", got)
	}
	conn, err := net.Dial("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = conn.Write([]byte(`{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"ok","values":[{"y":1}]}]}}` + "\n"))
	_ = conn.Close()
	got := waitInput(t, ch)
	if !strings.Contains(string(got.Raw), `"ok"`) {
		t.Fatalf("unexpected doc after replacing stale socket: %s", got.Raw)
	}
}

func waitSourceErr(t *testing.T, ch chan tea.Msg) SourceErrMsg {
	t.Helper()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case m := <-ch:
			if em, ok := m.(SourceErrMsg); ok {
				return em
			}
		case <-deadline:
			t.Fatal("timed out waiting for SourceErrMsg")
		}
	}
}

type countingReader struct {
	r io.Reader
	n atomic.Int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n.Add(int64(n))
	return n, err
}

func TestReadStreamLimitAllowsManySmallDocsAndAbortsOversizedDocEarly(t *testing.T) {
	const limit = 256
	small := `{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"a","values":[{"y":1}]}]}}` + "\n"
	if len(small) > limit {
		t.Fatalf("fixture too large: %d", len(small))
	}
	// 10 consecutive small documents exceed limit cumulatively (10 * ~89 > 256),
	// yet each individual document is within limit and must succeed.
	send, ch := collector()
	readStreamLimit(context.Background(), strings.NewReader(strings.Repeat(small, 10)), "stream", limit, send)
	for i := 0; i < 10; i++ {
		_ = waitInput(t, ch)
	}

	// One huge document (10 KiB) must abort early without reading the whole stream.
	huge := `{"pad":"` + strings.Repeat("x", 10_000) + `"}`
	cr := &countingReader{r: strings.NewReader(huge)}
	send2, ch2 := collector()
	readStreamLimit(context.Background(), cr, "socket:/tmp/test.sock", limit, send2)
	errMsg := waitSourceErr(t, ch2)
	if !errors.Is(errMsg.Err, ErrDocumentTooLarge) {
		t.Fatalf("expected ErrDocumentTooLarge, got %v", errMsg.Err)
	}
	if got := cr.n.Load(); got > 2*limit {
		t.Fatalf("ReadStream read %d bytes before aborting on limit=%d", got, limit)
	}

	// Pre-buffered second document slightly over limit (within read-ahead slack) is also rejected to the byte.
	justOver := `{"pad":"` + strings.Repeat("y", limit) + `"}`
	send3, ch3 := collector()
	readStreamLimit(context.Background(), strings.NewReader(small+justOver), "stdin", limit, send3)
	_ = waitInput(t, ch3)
	errMsg3 := waitSourceErr(t, ch3)
	if !errors.Is(errMsg3.Err, ErrDocumentTooLarge) {
		t.Fatalf("expected ErrDocumentTooLarge on second doc, got %v", errMsg3.Err)
	}
}

func TestWatchFileLimitRejectsOversizedFileAndRecovers(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "chart.json")
	const limit = 128
	if err := os.WriteFile(path, []byte(`{"pad":"`+strings.Repeat("x", 300)+`"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	send, ch := collector()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go watchFileLimit(ctx, path, 20*time.Millisecond, limit, send)

	errMsg := waitSourceErr(t, ch)
	if !errors.Is(errMsg.Err, ErrDocumentTooLarge) {
		t.Fatalf("expected ErrDocumentTooLarge, got %v", errMsg.Err)
	}

	// Rewriting the watched file back under limit recovers cleanly.
	time.Sleep(30 * time.Millisecond)
	if err := os.WriteFile(path, []byte(`{"v":42}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got := waitInput(t, ch)
	if !strings.Contains(string(got.Raw), `"v":42`) {
		t.Fatalf("expected recovery after shrinking file, got %s", got.Raw)
	}
}
