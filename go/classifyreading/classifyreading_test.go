package classifyreading

import (
	"encoding/json"
	"errors"
	"math"
	"testing"
)

func defaultProfile() ReadingProfile {
	return ReadingProfile{TimeoutMs: 5000, LateMs: 1500, MinScore: 0, MaxScore: 1}
}

func TestNormalFreshReading(t *testing.T) {
	got, err := ClassifyReading(json.RawMessage(`{"id":"r-1","receivedAtMs":1000,"respondedAtMs":1250,"score":0.75}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.Kind != "fresh" || got.ID != "r-1" || got.LatencyMs == nil || *got.LatencyMs != 250 || got.Action != "none" {
		t.Fatalf("unexpected classification: %+v", got)
	}
}

func TestEmptyAndWhitespaceIDFallback(t *testing.T) {
	got, err := ClassifyReading(json.RawMessage(`{"id":"   ","receivedAtMs":1000,"respondedAtMs":1100,"score":0.5}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.ID != "(missing id)" || got.Kind != "fresh" {
		t.Fatalf("expected (missing id) fresh, got %+v", got)
	}
}

func TestZeroLatencySilentAndTimeoutLimit(t *testing.T) {
	zero, err := ClassifyReading(json.RawMessage(`{"id":"z","receivedAtMs":500,"respondedAtMs":500,"score":0}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if zero.Kind != "fresh" || zero.LatencyMs == nil || *zero.LatencyMs != 0 {
		t.Fatalf("expected fresh zero latency, got %+v", zero)
	}

	silent, err := ClassifyReading(json.RawMessage(`{"id":"s","receivedAtMs":500,"respondedAtMs":null}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if silent.Kind != "silent" || silent.LatencyMs != nil {
		t.Fatalf("expected silent nil latency, got %+v", silent)
	}

	late, err := ClassifyReading(json.RawMessage(`{"id":"l","receivedAtMs":1000,"respondedAtMs":6001,"score":0.9}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if late.Kind != "late" || late.LatencyMs == nil || *late.LatencyMs != 5001 {
		t.Fatalf("expected late timeout reading, got %+v", late)
	}
}

func TestNegativeClockSkewIsGarbage(t *testing.T) {
	got, err := ClassifyReading(json.RawMessage(`{"id":"neg","receivedAtMs":2000,"respondedAtMs":1900,"score":0.5}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.Kind != "garbage" || got.LatencyMs == nil || *got.LatencyMs != -100 {
		t.Fatalf("expected garbage negative latency, got %+v", got)
	}
}

func TestUnicodeIDIsTrimmed(t *testing.T) {
	got, err := ClassifyReading(json.RawMessage(`{"id":"  日本語-é-α  ","receivedAtMs":1000,"respondedAtMs":1200,"score":0.8}`), defaultProfile())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.ID != "日本語-é-α" || got.Kind != "fresh" {
		t.Fatalf("expected trimmed unicode id, got %+v", got)
	}
}

func TestInvalidJSONAndProfileRejected(t *testing.T) {
	if _, err := ClassifyReading(json.RawMessage(`{broken`), defaultProfile()); !errors.Is(err, ErrInvalidJSON) {
		t.Fatalf("expected ErrInvalidJSON, got %v", err)
	}
	bad := ReadingProfile{TimeoutMs: 100, LateMs: 200, MinScore: 0, MaxScore: 1}
	if _, err := ClassifyReading(json.RawMessage(`{"id":"x","receivedAtMs":1}`), bad); !errors.Is(err, ErrInvalidProfile) {
		t.Fatalf("expected ErrInvalidProfile, got %v", err)
	}
	nanProf := ReadingProfile{TimeoutMs: math.NaN(), LateMs: 100, MinScore: 0, MaxScore: 1}
	if _, err := ClassifyReading(json.RawMessage(`{"id":"x","receivedAtMs":1}`), nanProf); !errors.Is(err, ErrInvalidProfile) {
		t.Fatalf("expected ErrInvalidProfile for NaN, got %v", err)
	}
}

func TestOverflowLatencyReturnsError(t *testing.T) {
	raw := json.RawMessage(`{"id":"ovf","receivedAtMs":-1e308,"respondedAtMs":1e308,"score":0.5}`)
	if _, err := ClassifyReading(raw, defaultProfile()); !errors.Is(err, ErrOverflow) {
		t.Fatalf("expected ErrOverflow, got %v", err)
	}
}
