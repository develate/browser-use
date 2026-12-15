// The relay understands framing only. Credentials and actions are handled by
// the extension and the desktop, and never written to stdout as diagnostics.
package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"time"
)

const limit = 256 << 10

var origin, version string

func frame(dst io.Writer, src io.Reader) error {
	var size uint32
	if err := binary.Read(src, binary.LittleEndian, &size); err != nil {
		return err
	}
	if size == 0 || size > limit {
		return errors.New("invalid size")
	}
	buf := make([]byte, 4+size)
	binary.LittleEndian.PutUint32(buf, size)
	if _, err := io.ReadFull(src, buf[4:]); err != nil {
		return err
	}
	if !json.Valid(buf[4:]) {
		return errors.New("invalid json")
	}
	if socket, ok := dst.(net.Conn); ok {
		socket.SetWriteDeadline(time.Now().Add(5 * time.Second))
	}
	n, err := dst.Write(buf)
	if err == nil && n != len(buf) {
		return io.ErrShortWrite
	}
	return err
}
func main() {
	if len(os.Args) < 2 || origin == "" || os.Args[1] != origin || version == "" {
		os.Exit(1)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		os.Exit(1)
	}
	socket, err := net.DialTimeout("unix", filepath.Join(home, ".develate-browser", "relay.sock"), 2*time.Second)
	if err != nil {
		os.Exit(1)
	}
	defer socket.Close()
	hello, _ := json.Marshal(map[string]any{"v": 1, "kind": "relay", "version": version, "origin": origin})
	if err = binary.Write(socket, binary.LittleEndian, uint32(len(hello))); err != nil {
		return
	}
	if _, err = socket.Write(hello); err != nil {
		return
	}
	done := make(chan struct{}, 2)
	pump := func(dst io.Writer, src io.Reader) {
		for frame(dst, src) == nil {
		}
		done <- struct{}{}
	}
	go pump(socket, os.Stdin)
	go pump(os.Stdout, socket)
	<-done
}
