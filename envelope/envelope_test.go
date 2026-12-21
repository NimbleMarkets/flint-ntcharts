package envelope

import (
	"strings"
	"testing"
)

func TestParseSuccessEnvelope(t *testing.T) {
	raw := []byte(`{"spec":{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"a","values":[{"y":1}]}]}},"warnings":[],"size":{"width":10,"height":5}}`)
	s, warns, err := Parse(raw)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if s.Type != "bar" || s.Width != 10 {
		t.Fatalf("spec mismatch: %+v", s)
	}
	if warns == nil {
		t.Fatal("warnings must be non-nil")
	}
}

func TestParseWarningMetadata(t *testing.T) {
	raw := []byte(`{"spec":{"type":"bar","width":10,"height":5,"data":{"series":[{"name":"a","values":[{"y":1}]}]}},"warnings":[{"severity":"warning","code":"overflow","message":"cut","channel":"x","field":"category","total":10,"shown":0,"needed":{"width":120},"omitted":["North","South"]}],"size":{"width":10,"height":5}}`)
	_, warns, err := Parse(raw)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if len(warns) != 1 {
		t.Fatalf("warnings = %+v", warns)
	}
	w := warns[0]
	if w.Total == nil || *w.Total != 10 || w.Shown == nil || *w.Shown != 0 {
		t.Fatalf("total/shown lost: %+v", w)
	}
	if w.Needed == nil || w.Needed.Width != 120 {
		t.Fatalf("needed dimensions lost: %+v", w)
	}
	if len(w.Omitted) != 2 || w.Omitted[0] != "North" || w.Omitted[1] != "South" {
		t.Fatalf("omitted values lost: %+v", w)
	}
}

func TestParseErrorEnvelope(t *testing.T) {
	_, _, err := Parse([]byte(`{"error":{"message":"Unknown chart type \"X\""}}`))
	if err == nil || !strings.Contains(err.Error(), "Unknown chart type") {
		t.Fatalf("error envelope must surface the message, got %v", err)
	}
}

func TestParseGarbage(t *testing.T) {
	if _, _, err := Parse([]byte(`nope`)); err == nil {
		t.Fatal("expected error for non-JSON")
	}
}

func TestParseRejectsMissingSpec(t *testing.T) {
	for _, raw := range []string{
		`{"warnings":[],"size":{"width":1,"height":1}}`,
		`{"spec":null,"warnings":[],"size":{"width":1,"height":1}}`,
	} {
		if _, _, err := Parse([]byte(raw)); err == nil {
			t.Fatalf("Parse(%s): expected error when spec is missing", raw)
		}
	}
}
