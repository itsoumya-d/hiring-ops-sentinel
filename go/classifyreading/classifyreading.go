// Package classifyreading classifies AI matching and chat readings as fresh, silent, late, or garbage. The Go version of `classifyReading` in `src/classify.ts`.
package classifyreading

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// ErrInvalidJSON reports that the raw reading argument is not valid JSON.
var ErrInvalidJSON = errors.New("reading payload is not valid JSON")

// ErrInvalidProfile reports that a ReadingProfile budget or score bound is not finite or inconsistent.
var ErrInvalidProfile = errors.New("reading profile contains non-finite or invalid bounds")

// ErrOverflow reports that a timestamp difference overflowed float64 range.
var ErrOverflow = errors.New("latency calculation overflowed finite float64 range")

// ReadingProfile holds the latency budgets and usable score bounds for classification.
type ReadingProfile struct {
	TimeoutMs float64 `json:"timeoutMs"`
	LateMs    float64 `json:"lateMs"`
	MinScore  float64 `json:"minScore"`
	MaxScore  float64 `json:"maxScore"`
}

// Classification is the single classification result and next action for one reading.
type Classification struct {
	ID        string   `json:"id"`
	Kind      string   `json:"kind"`
	LatencyMs *float64 `json:"latencyMs"`
	Reason    string   `json:"reason"`
	Action    string   `json:"action"`
}

func isFinite(v float64) bool {
	return !math.IsNaN(v) && !math.IsInf(v, 0)
}

func formatJSNumber(v float64) string {
	if v == 0 {
		return "0"
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func extractFiniteNumber(raw json.RawMessage) (float64, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return 0, false
	}
	// JSON numbers must start with '-' or an ASCII digit (reject strings, booleans, null, arrays, objects).
	first := trimmed[0]
	if first != '-' && (first < '0' || first > '9') {
		return 0, false
	}
	var num json.Number
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	if err := dec.Decode(&num); err != nil {
		return 0, false
	}
	v, err := num.Float64()
	if err != nil || !isFinite(v) {
		return 0, false
	}
	if v == 0 {
		v = 0
	}
	return v, true
}

func readingID(record map[string]json.RawMessage) string {
	raw, ok := record["id"]
	if !ok {
		return "(missing id)"
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '"' {
		return "(missing id)"
	}
	var s string
	if err := json.Unmarshal(trimmed, &s); err != nil {
		return "(missing id)"
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return "(missing id)"
	}
	return s
}

func isNullOrMissing(record map[string]json.RawMessage, key string) bool {
	raw, ok := record[key]
	if !ok {
		return true
	}
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

// ClassifyReading classifies one JSON reading payload as fresh, silent, late, or garbage.
func ClassifyReading(rawReading json.RawMessage, profile ReadingProfile) (Classification, error) {
	if !isFinite(profile.TimeoutMs) || !isFinite(profile.LateMs) || !isFinite(profile.MinScore) || !isFinite(profile.MaxScore) {
		return Classification{}, ErrInvalidProfile
	}
	if !(profile.LateMs > 0 && profile.TimeoutMs > profile.LateMs && profile.MinScore < profile.MaxScore) {
		return Classification{}, ErrInvalidProfile
	}

	trimmed := bytes.TrimSpace(rawReading)
	if len(trimmed) == 0 || !json.Valid(trimmed) {
		return Classification{}, ErrInvalidJSON
	}

	if trimmed[0] != '{' {
		return Classification{
			ID:        "(malformed)",
			Kind:      "garbage",
			LatencyMs: nil,
			Reason:    "reading must be a JSON object",
			Action:    "discard it, re-request the match, and attach the raw payload to the incident",
		}, nil
	}

	var record map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &record); err != nil {
		return Classification{}, ErrInvalidJSON
	}

	id := readingID(record)
	receivedAtMs, ok := extractFiniteNumber(record["receivedAtMs"])
	if !ok {
		return Classification{
			ID:        id,
			Kind:      "garbage",
			LatencyMs: nil,
			Reason:    "receivedAtMs must be a finite epoch-millisecond number",
			Action:    "fix the producer's timestamp field, discard the reading, and re-request the match",
		}, nil
	}

	if isNullOrMissing(record, "respondedAtMs") {
		return Classification{
			ID:        id,
			Kind:      "silent",
			LatencyMs: nil,
			Reason:    fmt.Sprintf("no response after receipt at %s", formatJSNumber(receivedAtMs)),
			Action:    fmt.Sprintf("retry the reading, and page the AI-service owner if it stays silent for another %s ms", formatJSNumber(profile.TimeoutMs)),
		}, nil
	}

	respondedAtMs, ok := extractFiniteNumber(record["respondedAtMs"])
	if !ok {
		return Classification{
			ID:        id,
			Kind:      "garbage",
			LatencyMs: nil,
			Reason:    "respondedAtMs must be null (no answer yet) or a finite epoch-millisecond number",
			Action:    "fix the producer's timestamp field, discard the reading, and re-request the match",
		}, nil
	}

	latencyMs := respondedAtMs - receivedAtMs
	if !isFinite(latencyMs) {
		return Classification{}, ErrOverflow
	}
	if latencyMs == 0 {
		latencyMs = 0
	}
	lat := latencyMs

	if latencyMs < 0 {
		return Classification{
			ID:        id,
			Kind:      "garbage",
			LatencyMs: &lat,
			Reason:    fmt.Sprintf("response timestamp %s precedes receipt %s", formatJSNumber(respondedAtMs), formatJSNumber(receivedAtMs)),
			Action:    "check clock synchronisation on the producer, discard the reading, and re-request the match",
		}, nil
	}

	if latencyMs > profile.TimeoutMs {
		return Classification{
			ID:        id,
			Kind:      "late",
			LatencyMs: &lat,
			Reason:    fmt.Sprintf("timed out: %s ms exceeds the %s ms response budget", formatJSNumber(latencyMs), formatJSNumber(profile.TimeoutMs)),
			Action:    fmt.Sprintf("alert the AI-service owner now: %s ms is past the %s ms timeout", formatJSNumber(latencyMs), formatJSNumber(profile.TimeoutMs)),
		}, nil
	}

	if latencyMs > profile.LateMs {
		return Classification{
			ID:        id,
			Kind:      "late",
			LatencyMs: &lat,
			Reason:    fmt.Sprintf("%s ms over the %s ms latency budget", formatJSNumber(latencyMs), formatJSNumber(profile.LateMs)),
			Action:    fmt.Sprintf("keep the result but alert the AI-service owner: %s ms over the %s ms budget", formatJSNumber(latencyMs), formatJSNumber(profile.LateMs)),
		}, nil
	}

	score, ok := extractFiniteNumber(record["score"])
	if !ok {
		return Classification{
			ID:        id,
			Kind:      "garbage",
			LatencyMs: &lat,
			Reason:    "score must be a finite number",
			Action:    "discard the score, re-request the match, and attach the raw payload to the incident",
		}, nil
	}

	if score < profile.MinScore || score > profile.MaxScore {
		return Classification{
			ID:        id,
			Kind:      "garbage",
			LatencyMs: &lat,
			Reason:    fmt.Sprintf("score %s is outside the usable range %s-%s", formatJSNumber(score), formatJSNumber(profile.MinScore), formatJSNumber(profile.MaxScore)),
			Action:    "discard the score, re-request the match, and attach the raw payload to the incident",
		}, nil
	}

	return Classification{
		ID:        id,
		Kind:      "fresh",
		LatencyMs: &lat,
		Reason:    fmt.Sprintf("answered in %s ms with score %s", formatJSNumber(latencyMs), formatJSNumber(score)),
		Action:    "none",
	}, nil
}
