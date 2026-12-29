# Notes: classifyreading

`ClassifyReading` mirrors `src/classify.ts` in Go, classifying one JSON AI reading payload as `fresh`, `silent`, `late`, or `garbage` against a `ReadingProfile` with explicit error returns for invalid JSON, invalid profiles, or float overflow.

## Design decisions

1. Accept `json.RawMessage` for the reading and decode fields lazily with `json.NewDecoder` plus `UseNumber`, so non-object payloads, strings, booleans, missing keys, and explicit `null` match JavaScript `typeof` checks without panicking or losing precision.
2. Keep `LatencyMs` as `*float64` without `omitempty`, so JSON serialization emits `"latencyMs": null` for malformed, missing-timestamp, and silent readings rather than dropping the field or substituting `0`.
3. Validate `ReadingProfile` bounds (`0 < lateMs < timeoutMs`, `minScore < maxScore`, all finite) and check `!isFinite(latencyMs)` after subtraction, returning sentinel errors (`ErrInvalidProfile`, `ErrInvalidJSON`, `ErrOverflow`) instead of silently propagating `NaN` or `Inf`.

## Interviewer questions

1. Q: Why did you format numbers with `strconv.FormatFloat(v, 'f', -1, 64)` instead of `%v`?
   A: `FormatFloat` with `'f'` and `-1` renders whole numbers without trailing decimals and avoids switching to scientific notation early, matching JavaScript template strings across the parity fixtures. Normalizing `-0` to `0` avoids printing `"-0"`.
2. Q: How do you distinguish a missing `respondedAtMs` from `respondedAtMs: false` or `"123"`?
   A: `isNullOrMissing` treats only an absent map entry or literal `null` as `silent`, while `extractFiniteNumber` rejects any raw JSON token not starting with `'-'` or a digit so strings and booleans become `garbage`.
3. Q: What happens if a producer sends extreme timestamps whose difference overflows `float64`?
   A: The `isFinite(latencyMs)` guard catches `Inf`/`NaN` immediately and returns `ErrOverflow` instead of producing an invalid `late` alert.
