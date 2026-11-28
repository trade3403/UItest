package main

import (
	"fmt"
	"log"
	"net"
	"os"
	"os/signal"
	"syscall"

	"github.com/pion/transport/v3/stdnet"
	"github.com/pion/turn/v4"
)

func main() {
	const realm = "globalchat-ci"
	username, password := os.Getenv("GLOBALCHAT_TURN_USER"), os.Getenv("GLOBALCHAT_TURN_PASSWORD")
	if username == "" || password == "" {
		log.Fatal("missing test TURN credentials")
	}

	socket, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	defer socket.Close()

	server, err := turn.NewServer(turn.ServerConfig{
		Realm: realm,
		AuthHandler: func(user, realm string, _ net.Addr) ([]byte, bool) {
			if user != username || realm != "globalchat-ci" {
				return nil, false
			}
			return turn.GenerateAuthKey(user, realm, password), true
		},
		PacketConnConfigs: []turn.PacketConnConfig{{
			PacketConn: socket,
			RelayAddressGenerator: &turn.RelayAddressGeneratorStatic{
				RelayAddress: net.IPv4(127, 0, 0, 1),
				Address:      "127.0.0.1",
				// The fixed loopback fixture only needs the standard UDP socket methods.
				Net: &stdnet.Net{},
			},
			PermissionHandler: func(_ net.Addr, peerIP net.IP) bool {
				return peerIP.IsLoopback()
			},
		}},
	})
	if err != nil {
		log.Fatal(err)
	}
	defer server.Close()

	ctx := make(chan os.Signal, 1)
	signal.Notify(ctx, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(ctx)
	fmt.Println(socket.LocalAddr().String())
	<-ctx
}
