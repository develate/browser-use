package main

import (
	"bytes"
	"testing"
)

func TestFrame(t *testing.T) {
	for _, s := range []string{"", "\x01", "\x00\x00\x00\x00", "\x01\x00\x04\x00", "\x03\x00\x00\x00{}", "\x02\x00\x00\x00xx"} {
		var out bytes.Buffer
		if frame(&out, bytes.NewBufferString(s)) == nil || out.Len() > 0 {
			t.Fatal("forwarded invalid frame")
		}
	}
	s := "\x02\x00\x00\x00{}"
	var out bytes.Buffer
	in := bytes.NewBufferString(s + s)
	if frame(&out, in) != nil || out.String() != s || in.String() != s {
		t.Fatal("frame boundary")
	}
}
