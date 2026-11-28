package natfixture

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/logging"
	"github.com/pion/rtp/codecs"
	"github.com/pion/transport/v3"
	"github.com/pion/transport/v3/vnet"
	"github.com/pion/turn/v4"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"
)

const turnIP = "203.0.113.10"
const turnAddr = turnIP + ":3478"
const turnUser = "ice-test-user"
const turnSecret = "ice-test-password"
const turnRealm = "virtual-media.test"

type endpoint struct {
	privateSubnet string
	privateIP     string
	wanIP         string
}

var endpoints = []endpoint{
	{"10.21.0.0/24", "10.21.0.2", "203.0.113.21"},
	{"10.22.0.0/24", "10.22.0.2", "203.0.113.22"},
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func cleanup(t *testing.T, close func() error) {
	t.Helper()
	t.Cleanup(func() { check(t, close()) })
}

// The replacement access network has its own private subnet and WAN mapping.
var replacement = endpoint{"10.23.0.0/24", "10.23.0.2", "203.0.113.23"}

type routePolicy struct {
	blockDirect atomic.Bool
	oldOffline  atomic.Bool
	directDrops atomic.Int64
	oldDrops    atomic.Int64
	newTraffic  atomic.Int64
}

func (p *routePolicy) forward(packet vnet.Chunk) bool {
	src := packet.SourceAddr().(*net.UDPAddr).IP.String()
	dst := packet.DestinationAddr().(*net.UDPAddr).IP.String()
	first, second := endpoints[0].wanIP, endpoints[1].wanIP
	if p.oldOffline.Load() {
		if src == first || dst == first {
			p.oldDrops.Add(1)
			return false
		}
		first = replacement.wanIP
	}
	if p.blockDirect.Load() && ((src == first && dst == second) || (src == second && dst == first)) {
		p.directDrops.Add(1)
		return false
	}
	if src == replacement.wanIP || dst == replacement.wanIP {
		p.newTraffic.Add(1)
	}
	return true
}

// switchableNet changes where ICE discovers and opens IPv4/UDP sockets. Already
// open sockets stay on their original network and are cut off by the WAN policy.
type switchableNet struct {
	*vnet.Net
	current atomic.Pointer[vnet.Net]
}

func newSwitchableNet(initial *vnet.Net) *switchableNet {
	network := &switchableNet{Net: initial}
	network.current.Store(initial)
	return network
}

func (n *switchableNet) Interfaces() ([]*transport.Interface, error) {
	return n.current.Load().Interfaces()
}

func (n *switchableNet) ListenPacket(network, address string) (net.PacketConn, error) {
	return n.current.Load().ListenPacket(network, address)
}

func (n *switchableNet) ListenUDP(network string, local *net.UDPAddr) (transport.UDPConn, error) {
	return n.current.Load().ListenUDP(network, local)
}

func (n *switchableNet) DialUDP(network string, local, remote *net.UDPAddr) (transport.UDPConn, error) {
	return n.current.Load().DialUDP(network, local, remote)
}

func (n *switchableNet) ResolveUDPAddr(network, address string) (*net.UDPAddr, error) {
	return n.current.Load().ResolveUDPAddr(network, address)
}

func testNetwork(t *testing.T, policy *routePolicy, handoff bool) []*vnet.Net {
	t.Helper()
	logger := logging.NewDefaultLoggerFactory()
	wan, err := vnet.NewRouter(&vnet.RouterConfig{CIDR: "203.0.113.0/24", LoggerFactory: logger})
	check(t, err)
	wan.AddChunkFilter(policy.forward)
	addresses := endpoints
	if handoff {
		addresses = append(append([]endpoint(nil), endpoints...), replacement)
	}

	networks := make([]*vnet.Net, 0, len(addresses))
	for _, end := range addresses {
		router, err := vnet.NewRouter(&vnet.RouterConfig{
			CIDR: end.privateSubnet, LoggerFactory: logger, StaticIPs: []string{end.wanIP},
			NATType: &vnet.NATType{
				Mode: vnet.NATModeNormal, MappingBehavior: vnet.EndpointIndependent,
				FilteringBehavior: vnet.EndpointIndependent,
			},
		})
		check(t, err)
		check(t, wan.AddRouter(router))
		peerNet, err := vnet.NewNet(&vnet.NetConfig{StaticIPs: []string{end.privateIP}})
		check(t, err)
		check(t, router.AddNet(peerNet))
		networks = append(networks, peerNet)
	}

	turnNet, err := vnet.NewNet(&vnet.NetConfig{StaticIPs: []string{turnIP}})
	check(t, err)
	check(t, wan.AddNet(turnNet))
	check(t, wan.Start())
	cleanup(t, wan.Stop)
	socket, err := turnNet.ListenPacket("udp4", turnAddr)
	check(t, err)
	server, err := turn.NewServer(turn.ServerConfig{
		Realm: turnRealm, LoggerFactory: logger,
		AuthHandler: func(user, realm string, _ net.Addr) ([]byte, bool) {
			if user != turnUser || realm != turnRealm {
				return nil, false
			}
			return turn.GenerateAuthKey(user, realm, turnSecret), true
		},
		PacketConnConfigs: []turn.PacketConnConfig{{
			PacketConn: socket,
			RelayAddressGenerator: &turn.RelayAddressGeneratorStatic{
				RelayAddress: net.ParseIP(turnIP), Address: turnIP, Net: turnNet,
			},
		}},
	})
	if err != nil {
		_ = socket.Close()
		t.Fatal(err)
	}
	cleanup(t, server.Close)
	return networks
}

type signaller struct {
	t            *testing.T
	client       *http.Client
	base         string
	retrySignals bool
}

func (s signaller) request(path, token string, body any, status int, reply any) {
	s.t.Helper()
	method := http.MethodGet
	var payload []byte
	if body != nil {
		method = http.MethodPost
		var err error
		payload, err = json.Marshal(body)
		check(s.t, err)
	}
	response, err := s.requestOnce(method, path, token, payload, status, reply != nil)
	signalsPath, _, _ := strings.Cut(path, "?")
	if s.retrySignals && strings.HasSuffix(signalsPath, "/signals") &&
		(errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)) {
		response, err = s.requestOnce(method, path, token, payload, status, reply != nil)
	}
	check(s.t, err)
	if reply != nil {
		check(s.t, json.Unmarshal(response, reply))
	}
}

func (s signaller) requestOnce(method, path, token string, payload []byte, status int, readBody bool) ([]byte, error) {
	req, err := http.NewRequest(method, s.base+path, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if len(payload) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	response, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != status {
		return nil, fmt.Errorf("%s %s returned HTTP %d, expected %d", method, path, response.StatusCode, status)
	}
	if !readBody {
		_, err := io.Copy(io.Discard, response.Body)
		return nil, err
	}
	return io.ReadAll(response.Body)
}

func (s signaller) exchange(path, sender, receiver, generation string, cursor *int64, description *webrtc.SessionDescription) webrtc.SessionDescription {
	s.t.Helper()
	kind := description.Type.String()
	var posted struct{ ID int64 }
	s.request(path, sender, map[string]any{
		"kind": kind, "request_id": generation + "-" + kind, "payload": map[string]string{"sdp": description.SDP},
	}, 200, &posted)
	var result struct {
		NextAfter int64 `json:"next_after"`
		Signals   []struct {
			ID      int64
			Kind    string
			Payload struct{ SDP string }
		}
	}
	s.request(fmt.Sprintf("%s?after=%d", path, *cursor), receiver, nil, 200, &result)
	if len(result.Signals) != 1 || result.Signals[0].Kind != kind || result.Signals[0].ID != posted.ID ||
		result.NextAfter != posted.ID || result.NextAfter <= *cursor {
		s.t.Fatalf("expected one new %s signal for %s", kind, generation)
	}
	*cursor = result.NextAfter
	return webrtc.SessionDescription{Type: description.Type, SDP: result.Signals[0].Payload.SDP}
}

type testPeer struct {
	pc    *webrtc.PeerConnection
	audio *webrtc.TrackLocalStaticSample
	video *webrtc.TrackLocalStaticSample
}

type receivedTrack struct {
	endpoint int
	kind     webrtc.RTPCodecType
	phase    int
	err      error
}

type mediaSample struct {
	audio []byte
	video []byte
}

const minimumPackets = 8

func sampleMedia(t *testing.T) []mediaSample {
	t.Helper()
	decode := func(encoded string) []byte {
		data, err := base64.StdEncoding.DecodeString(encoded)
		check(t, err)
		return data
	}
	// FFmpeg-generated 32×32 green and red VP8 keyframes and an Opus tone.
	// Distinct payloads confirm that frames received after restart are new.
	return []mediaSample{
		{[]byte{0xf8, 0xff, 0xfe}, decode("EAMAnQEqIAAgAABHCIWFiIWEiAICAnWqA/gD+gIIWQy9AP79bvP/4rWHWcX/it//02TxV4z/6YsA")},
		{decode("eIIBt2xHJOoCRm/6tgOMgTTW6F4B6xuxXu/JeBjyCrMhQczRpp/hipuGnWuB6gSe60CKK0dQKAnQRlMAdE22n3rD9AD5"),
			decode("EAMAnQEqIAAgAABHCIWFiIWEiAICAnWqA/gD+gIIWQy9AP79bvP/45k3MMT/jm3/8WE8DijI//FRAA==")},
	}
}

func newPeer(t *testing.T, network transport.Net, includeTurn bool, index int, received chan<- receivedTrack, samples []mediaSample) testPeer {
	t.Helper()
	settings := webrtc.SettingEngine{}
	settings.SetNet(network)
	settings.SetNetworkTypes([]webrtc.NetworkType{webrtc.NetworkTypeUDP4})
	settings.SetICEMulticastDNSMode(ice.MulticastDNSModeDisabled)
	settings.SetRelayAcceptanceMinWait(500 * time.Millisecond)
	settings.SetICETimeouts(time.Second, 2*time.Second, 500*time.Millisecond)
	servers := []webrtc.ICEServer{{URLs: []string{"stun:" + turnAddr}}}
	if includeTurn {
		servers = append(servers, webrtc.ICEServer{
			URLs: []string{"turn:" + turnAddr + "?transport=udp"}, Username: turnUser, Credential: turnSecret,
		})
	}
	pc, err := webrtc.NewAPI(webrtc.WithSettingEngine(settings)).NewPeerConnection(webrtc.Configuration{
		ICEServers: servers, BundlePolicy: webrtc.BundlePolicyMaxBundle,
	})
	check(t, err)
	cleanup(t, pc.Close)

	audio, err := webrtc.NewTrackLocalStaticSample(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus}, "audio", "test")
	check(t, err)
	video, err := webrtc.NewTrackLocalStaticSample(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8}, "video", "test")
	check(t, err)
	for _, track := range []*webrtc.TrackLocalStaticSample{audio, video} {
		sender, err := pc.AddTrack(track)
		check(t, err)
		go func() {
			for {
				if _, _, err := sender.ReadRTCP(); err != nil {
					return
				}
			}
		}()
	}

	pc.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		counts := make([]int, len(samples))
		for {
			packet, _, err := track.ReadRTP()
			if err != nil {
				return
			}
			payload := packet.Payload
			if track.Kind() == webrtc.RTPCodecTypeVideo {
				var vp8 codecs.VP8Packet
				payload, err = vp8.Unmarshal(payload)
			}
			phase := findMediaPhase(samples, track.Kind(), payload)
			if err != nil || phase < 0 {
				received <- receivedTrack{endpoint: index, kind: track.Kind(),
					err: fmt.Errorf("unexpected media payload: endpoint=%d kind=%s", index, track.Kind())}
				return
			}
			counts[phase]++
			if counts[phase] == minimumPackets {
				received <- receivedTrack{endpoint: index, kind: track.Kind(), phase: phase}
			}
		}
	})
	return testPeer{pc, audio, video}
}

func findMediaPhase(samples []mediaSample, kind webrtc.RTPCodecType, payload []byte) int {
	for phase, sample := range samples {
		expected := sample.audio
		if kind == webrtc.RTPCodecTypeVideo {
			expected = sample.video
		}
		if bytes.Equal(expected, payload) {
			return phase
		}
	}
	return -1
}

func gather(t *testing.T, peer *webrtc.PeerConnection, description webrtc.SessionDescription) *webrtc.SessionDescription {
	t.Helper()
	done := webrtc.GatheringCompletePromise(peer)
	check(t, peer.SetLocalDescription(description))
	select {
	case <-done:
		return peer.LocalDescription()
	case <-time.After(8 * time.Second):
		t.Fatal("ICE candidate gathering timed out")
		return nil
	}
}

func checkCandidates(t *testing.T, description *webrtc.SessionDescription, end endpoint, includeTurn bool) {
	t.Helper()
	found := map[string]string{}
	for _, line := range strings.Split(description.SDP, "\n") {
		if strings.HasPrefix(line, "a=candidate:") {
			fields := strings.Fields(line)
			found[fields[7]] = fields[4]
		}
	}
	if found["host"] != end.privateIP || found["srflx"] != end.wanIP ||
		(includeTurn && found["relay"] != turnIP) || (!includeTurn && found["relay"] != "") {
		t.Fatalf("wrong %s candidates for host %s: %v", description.Type, end.privateIP, found)
	}
}

func sendMedia(t *testing.T, peers []testPeer, sample mediaSample) {
	t.Helper()
	const samplePeriod = 20 * time.Millisecond
	for _, peer := range peers {
		check(t, peer.audio.WriteSample(media.Sample{Data: sample.audio, Duration: samplePeriod}))
		check(t, peer.video.WriteSample(media.Sample{Data: sample.video, Duration: samplePeriod}))
	}
}

func waitForMedia(t *testing.T, peers []testPeer, received <-chan receivedTrack, phase int, sample mediaSample) {
	t.Helper()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.After(12 * time.Second)
	verified := map[struct {
		end  int
		kind webrtc.RTPCodecType
	}]bool{}
	for len(verified) < 4 {
		select {
		case track := <-received:
			check(t, track.err)
			if track.phase != phase {
				t.Fatalf("unexpected media phase %d, expected %d", track.phase, phase)
			}
			verified[struct {
				end  int
				kind webrtc.RTPCodecType
			}{track.endpoint, track.kind}] = true
		case <-ticker.C:
			sendMedia(t, peers, sample)
		case <-deadline:
			t.Fatalf("media timed out: received=%v, ICE=%s/%s", verified, peers[0].pc.ICEConnectionState(), peers[1].pc.ICEConnectionState())
		}
	}
}

func isTurnEndpoint(candidate *webrtc.ICECandidate) bool {
	// A relay discovered by an incoming check can be labeled peer-reflexive.
	// This topology reserves the entire TURN IP for the relay and STUN service.
	return candidate.Typ == webrtc.ICECandidateTypeRelay || candidate.Address == turnIP
}

func candidateLabel(candidate *webrtc.ICECandidate) string {
	if isTurnEndpoint(candidate) && candidate.Typ != webrtc.ICECandidateTypeRelay {
		return candidate.Typ.String() + "(turn)"
	}
	return candidate.Typ.String()
}

func checkSelected(t *testing.T, peers []testPeer, useRelay bool) []string {
	t.Helper()
	var pairs []string
	for _, peer := range peers {
		pair, err := peer.pc.GetTransceivers()[0].Sender().Transport().ICETransport().GetSelectedCandidatePair()
		check(t, err)
		if pair == nil {
			t.Fatal("no selected ICE candidate pair")
		}
		isRelay := isTurnEndpoint(pair.Local) || isTurnEndpoint(pair.Remote)
		if isRelay != useRelay {
			t.Fatalf("unexpected selected ICE pair: %v", pair)
		}
		pairs = append(pairs, candidateLabel(pair.Local)+"/"+candidateLabel(pair.Remote))
	}
	return pairs
}

func waitForICENomination(t *testing.T, peers []testPeer) {
	t.Helper()
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.After(8 * time.Second)
	for {
		nominated := 0
		for _, peer := range peers {
			transport := peer.pc.GetTransceivers()[0].Sender().Transport().ICETransport()
			pair, err := transport.GetSelectedCandidatePair()
			check(t, err)
			if pair != nil {
				nominated++
			}
		}
		if nominated == len(peers) {
			return
		}
		select {
		case <-ticker.C:
		case <-deadline:
			t.Fatalf("ICE restart did not nominate both paths: %s/%s", peers[0].pc.ICEConnectionState(), peers[1].pc.ICEConnectionState())
		}
	}
}

func waitForICEFailure(t *testing.T, peers []testPeer) {
	t.Helper()
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.After(10 * time.Second)
	for {
		caller, callee := peers[0].pc.ICEConnectionState(), peers[1].pc.ICEConnectionState()
		for _, peer := range peers {
			pair, err := peer.pc.GetTransceivers()[0].Sender().Transport().ICETransport().GetSelectedCandidatePair()
			check(t, err)
			if pair != nil {
				t.Fatalf("direct path unexpectedly connected: %v", pair)
			}
		}
		if caller == webrtc.ICEConnectionStateFailed && callee == webrtc.ICEConnectionStateFailed {
			return
		}
		select {
		case <-ticker.C:
		case <-deadline:
			t.Fatalf("expected ICE failure, got %s/%s", caller, callee)
		}
	}
}

func negotiate(t *testing.T, s signaller, path string, tokens []string, peers []testPeer,
	includeTurn, restart bool, caller endpoint, cursors *[2]int64,
) [2]string {
	t.Helper()
	generation := "initial"
	if restart {
		generation = "restart"
	}
	offer, err := peers[0].pc.CreateOffer(&webrtc.OfferOptions{ICERestart: restart})
	check(t, err)
	localOffer := gather(t, peers[0].pc, offer)
	checkCandidates(t, localOffer, caller, includeTurn)
	check(t, peers[1].pc.SetRemoteDescription(s.exchange(path+"/signals", tokens[0], tokens[1], generation, &cursors[1], localOffer)))
	answer, err := peers[1].pc.CreateAnswer(nil)
	check(t, err)
	localAnswer := gather(t, peers[1].pc, answer)
	checkCandidates(t, localAnswer, endpoints[1], includeTurn)
	check(t, peers[0].pc.SetRemoteDescription(s.exchange(path+"/signals", tokens[1], tokens[0], generation, &cursors[0], localAnswer)))
	return [2]string{iceFragment(t, localOffer), iceFragment(t, localAnswer)}
}

func iceFragment(t *testing.T, description *webrtc.SessionDescription) string {
	t.Helper()
	for _, line := range strings.Split(description.SDP, "\n") {
		if value, ok := strings.CutPrefix(strings.TrimSpace(line), "a=ice-ufrag:"); ok && value != "" {
			return value
		}
	}
	t.Fatal("SDP is missing ICE username fragment")
	return ""
}

func waitForICEInterruption(t *testing.T, peers []testPeer, sample mediaSample) {
	t.Helper()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.After(8 * time.Second)
	for {
		state := peers[0].pc.ICEConnectionState()
		if state == webrtc.ICEConnectionStateDisconnected || state == webrtc.ICEConnectionStateFailed {
			return
		}
		select {
		case <-ticker.C:
			sendMedia(t, peers, sample)
		case <-deadline:
			t.Fatalf("direct connection did not report interruption: %s", state)
		}
	}
}

func TestNATCall(t *testing.T) {
	base := os.Getenv("GLOBALCHAT_NAT_API")
	if base == "" {
		t.Fatal("GLOBALCHAT_NAT_API is required")
	}
	s := signaller{t: t, client: &http.Client{Timeout: 6 * time.Second}, base: base}
	tokens := make([]string, 0, 2)
	for _, name := range []string{"nat_alice", "nat_bob"} {
		credentials := map[string]string{"username": name, "password": "Test-password-234"}
		s.request("/api/v1/register", "", credentials, 201, nil)
		var login struct {
			AccessToken string `json:"access_token"`
		}
		s.request("/api/v1/login", "", credentials, 200, &login)
		tokens = append(tokens, login.AccessToken)
	}
	samples := sampleMedia(t)
	for _, tc := range []struct {
		name              string
		blockDirect       bool
		includeTurn       bool
		recoverCall       bool
		handoff           bool
		relayAfterRestart bool
		loseSignaling     bool
	}{
		{name: "direct-preferred", includeTurn: true},
		{name: "blocked-without-turn", blockDirect: true},
		{name: "automatic-turn", blockDirect: true, includeTurn: true},
		{name: "restart-live-call", includeTurn: true, recoverCall: true, relayAfterRestart: true},
		{name: "handoff-direct", includeTurn: true, recoverCall: true, handoff: true},
		{name: "handoff-turn", includeTurn: true, recoverCall: true, handoff: true, relayAfterRestart: true},
		{name: "handoff-signal-reconnect", includeTurn: true, recoverCall: true, handoff: true, relayAfterRestart: true, loseSignaling: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := signaller{t: t, client: s.client, base: s.base}
			policy := &routePolicy{}
			policy.blockDirect.Store(tc.blockDirect)
			network := testNetwork(t, policy, tc.handoff)
			callerNetwork := newSwitchableNet(network[0])
			received := make(chan receivedTrack, 12)
			peers := []testPeer{
				newPeer(t, callerNetwork, tc.includeTurn, 0, received, samples),
				newPeer(t, network[1], tc.includeTurn, 1, received, samples),
			}
			var ringing struct{ ID, State string }
			s.request("/api/v1/calls", tokens[0], map[string]string{
				"callee": "nat_bob", "media": "video", "request_id": tc.name,
			}, 200, &ringing)
			if ringing.ID == "" || ringing.State != "ringing" {
				t.Fatal("call did not start ringing")
			}
			path := "/api/v1/calls/" + ringing.ID
			s.request(path+"/actions", tokens[1], map[string]string{"action": "accept"}, 200, nil)
			var signalCursors [2]int64
			baseCredentials := negotiate(t, s, path, tokens, peers, tc.includeTurn, false, endpoints[0], &signalCursors)
			start := time.Now()
			var pairs []string
			if tc.includeTurn {
				waitForMedia(t, peers, received, 0, samples[0])
				pairs = checkSelected(t, peers, tc.blockDirect)
			} else {
				waitForICEFailure(t, peers)
				pairs = []string{"failed", "failed"}
			}
			if tc.blockDirect && policy.directDrops.Load() == 0 {
				t.Fatal("WAN policy did not block any direct probes")
			}
			t.Logf("scenario=%s selected_pairs=%v blocked_datagrams=%d time_after_answer_ms=%d",
				tc.name, pairs, policy.directDrops.Load(), time.Since(start).Milliseconds())
			if tc.recoverCall {
				brokenAt := time.Now()
				callerAddress := endpoints[0]
				policy.blockDirect.Store(tc.relayAfterRestart)
				if tc.handoff {
					policy.oldOffline.Store(true)
					callerNetwork.current.Store(network[2])
					callerAddress = replacement
				}
				waitForICEInterruption(t, peers, samples[0])
				detectedAfter := time.Since(brokenAt)
				restartedAt := time.Now()
				var signalFaults *signalFaultProxy
				if tc.loseSignaling {
					var proxyURL string
					signalFaults, proxyURL = startSignalFaultProxy(t, s.base)
					reconnectTransport := &http.Transport{DisableKeepAlives: true}
					t.Cleanup(reconnectTransport.CloseIdleConnections)
					s = signaller{t: t, client: &http.Client{Transport: reconnectTransport, Timeout: 6 * time.Second},
						base: proxyURL, retrySignals: true}
				}
				restartedCredentials := negotiate(t, s, path, tokens, peers, true, true, callerAddress, &signalCursors)
				for peer, credentials := range restartedCredentials {
					if credentials == baseCredentials[peer] {
						t.Fatalf("peer %d reused its ICE credentials on restart", peer)
					}
				}
				waitForICENomination(t, peers)
				recoveredPairs := checkSelected(t, peers, tc.relayAfterRestart)
				waitForMedia(t, peers, received, 1, samples[1])
				recoveredAt := time.Now()
				if signalFaults != nil {
					signalFaults.assertReplayed(t)
				}
				if tc.relayAfterRestart && policy.directDrops.Load() == 0 {
					t.Fatal("no direct datagrams were blocked during restart")
				}
				if tc.handoff && (policy.oldDrops.Load() == 0 || policy.newTraffic.Load() == 0) {
					t.Fatal("handoff did not isolate the old network and use the replacement network")
				}
				for _, token := range tokens {
					var active struct{ ID, State string }
					s.request(path, token, nil, 200, &active)
					if active.ID != ringing.ID || active.State != "accepted" {
						t.Fatalf("call changed during restart: %v", active)
					}
				}
				t.Logf("recovery scenario=%s initial_pairs=%v recovered_pairs=%v failure_detection_ms=%d restart_to_media_ms=%d outage_ms=%d",
					tc.name, pairs, recoveredPairs, detectedAfter.Milliseconds(), recoveredAt.Sub(restartedAt).Milliseconds(),
					recoveredAt.Sub(brokenAt).Milliseconds())
				if tc.handoff {
					t.Logf("handoff old_wan=%s new_wan=%s old_wan_drops=%d new_wan_datagrams=%d new_direct_drops=%d",
						endpoints[0].wanIP, replacement.wanIP, policy.oldDrops.Load(), policy.newTraffic.Load(), policy.directDrops.Load())
				}
			}
			var ended struct{ State string }
			s.request(path+"/actions", tokens[0], map[string]string{"action": "hangup"}, 200, &ended)
			if ended.State != "ended" {
				t.Fatal("call did not end")
			}
			for _, token := range tokens {
				s.request(path+"/signals", token, nil, 409, nil)
			}
		})
	}
}
