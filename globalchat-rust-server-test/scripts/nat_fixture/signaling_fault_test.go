package natfixture

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
)

type interruptedResponse struct {
	body     []byte
	replayed bool
}

type signalFaultProxy struct {
	target    *url.URL
	transport *http.Transport
	mu        sync.Mutex
	faults    map[string]interruptedResponse
}

func startSignalFaultProxy(t *testing.T, target string) (*signalFaultProxy, string) {
	t.Helper()
	base, err := url.Parse(target)
	check(t, err)
	p := &signalFaultProxy{
		target: base, transport: &http.Transport{},
		faults: make(map[string]interruptedResponse),
	}
	t.Cleanup(p.transport.CloseIdleConnections)
	server := httptest.NewServer(p)
	t.Cleanup(server.Close)
	return p, server.URL
}

func (p *signalFaultProxy) ServeHTTP(w http.ResponseWriter, incoming *http.Request) {
	key, err := signalFaultKey(incoming)
	if err != nil {
		http.Error(w, "invalid test signal request", http.StatusBadRequest)
		return
	}

	req := incoming.Clone(incoming.Context())
	req.URL.Scheme, req.URL.Host = p.target.Scheme, p.target.Host
	req.Host, req.RequestURI = p.target.Host, ""
	upstream, err := p.transport.RoundTrip(req)
	if err != nil {
		http.Error(w, "test proxy could not reach the signaling server", http.StatusBadGateway)
		return
	}
	defer upstream.Body.Close()
	payload, err := io.ReadAll(upstream.Body)
	if err != nil {
		http.Error(w, "test proxy received an incomplete upstream response", http.StatusBadGateway)
		return
	}

	if key != "" && upstream.StatusCode == http.StatusOK {
		drop, err := p.record(key, payload)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		if drop {
			p.disconnect(w, incoming.Method, payload)
			return
		}
	}
	w.Header().Set("Content-Type", upstream.Header.Get("Content-Type"))
	w.WriteHeader(upstream.StatusCode)
	_, _ = w.Write(payload)
}

func signalFaultKey(req *http.Request) (string, error) {
	if !strings.HasSuffix(req.URL.Path, "/signals") {
		return "", nil
	}
	switch req.Method {
	case http.MethodGet:
		if cursor := req.URL.Query().Get("after"); cursor != "" && cursor != "0" {
			return "GET:" + cursor, nil
		}
	case http.MethodPost:
		payload, err := io.ReadAll(req.Body)
		if err != nil {
			return "", err
		}
		_ = req.Body.Close()
		req.Body = io.NopCloser(bytes.NewReader(payload))
		var signal struct {
			RequestID string `json:"request_id"`
		}
		if err := json.Unmarshal(payload, &signal); err != nil {
			return "", err
		}
		if signal.RequestID == "restart-offer" || signal.RequestID == "restart-answer" {
			return "POST:" + signal.RequestID, nil
		}
	}
	return "", nil
}

func (p *signalFaultProxy) record(key string, body []byte) (bool, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	first, exists := p.faults[key]
	if !exists {
		p.faults[key] = interruptedResponse{body: body}
		return true, nil
	}
	if first.replayed || !bytes.Equal(first.body, body) {
		return false, fmt.Errorf("signaling replay changed the upstream response or retried more than once: %s", key)
	}
	first.replayed = true
	p.faults[key] = first
	return false, nil
}

func (p *signalFaultProxy) disconnect(w http.ResponseWriter, method string, payload []byte) {
	conn, writer, err := http.NewResponseController(w).Hijack()
	if err != nil {
		http.Error(w, "test proxy could not disconnect the client", http.StatusInternalServerError)
		return
	}
	defer conn.Close()
	if method == http.MethodGet {
		// Let the client see the headers and some JSON, then close before
		// Content-Length bytes arrive. A partial page must not advance a cursor.
		_, _ = fmt.Fprintf(writer, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n", len(payload))
		_, _ = writer.Write(payload[:len(payload)/2])
		_ = writer.Flush()
	}
}

func (p *signalFaultProxy) assertReplayed(t *testing.T) {
	t.Helper()
	p.mu.Lock()
	defer p.mu.Unlock()
	var posts, pages int
	for key, fault := range p.faults {
		if !fault.replayed {
			t.Fatalf("signaling request did not replay successfully: %s", key)
		}
		if strings.HasPrefix(key, "POST:") {
			posts++
		} else {
			pages++
		}
	}
	if posts != 2 || pages != 2 {
		t.Fatalf("expected to drop and replay two signaling writes and two pages, got %d/%d", posts, pages)
	}
	t.Logf("signal_reconnect post_responses_lost=%d partial_pages=%d identical_replays=%d", posts, pages, posts+pages)
}
