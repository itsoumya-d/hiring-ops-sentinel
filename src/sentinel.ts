import { classifyReading, type Classification, type ReadingKind } from "./classify.ts";
import type { ReadingProfile } from "./packs.ts";

export interface SentinelOptions {
  profile: ReadingProfile;
  capacity?: number;
  cooldownMs?: number;
}

export interface SubmitResult {
  accepted: boolean;
  queued: number;
  droppedOldest: number;
}

export interface Alert {
  key: string;
  kind: Exclude<ReadingKind, "fresh">;
  id: string;
  action: string;
}

export interface ProcessResult {
  classifications: Classification[];
  alerts: Alert[];
  suppressed: number;
}

export interface SentinelStats {
  queued: number;
  capacity: number;
  accepted: number;
  droppedOldest: number;
  alerts: number;
  suppressed: number;
}

/**
 * Bounded ingest queue + classifier + alert de-duplicator for AI readings.
 *
 * The queue has a hard capacity: when it is full the OLDEST reading is
 * dropped (and counted) so a burst never grows memory without limit.
 * Alerts are de-duplicated per kind and candidate for cooldownMs, and
 * every alert carries the action to take next.
 */
export class HiringOpsSentinel {
  readonly #profile: ReadingProfile;
  readonly #capacity: number;
  readonly #cooldownMs: number;
  #queue: unknown[] = [];
  #lastAlertMs = new Map<string, number>();
  #accepted = 0;
  #droppedOldest = 0;
  #alerts = 0;
  #suppressed = 0;

  constructor(options: SentinelOptions) {
    const capacity = options.capacity ?? 100;
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`capacity must be an integer >= 1 (got ${capacity}). Next: pass e.g. 100.`);
    }
    const cooldownMs = options.cooldownMs ?? 60_000;
    if (!Number.isFinite(cooldownMs) || cooldownMs < 0) {
      throw new RangeError(`cooldownMs must be a finite number >= 0 (got ${cooldownMs}). Next: pass e.g. 60000.`);
    }
    this.#profile = options.profile;
    this.#capacity = capacity;
    this.#cooldownMs = cooldownMs;
  }

  get capacity(): number {
    return this.#capacity;
  }

  get stats(): SentinelStats {
    return {
      queued: this.#queue.length,
      capacity: this.#capacity,
      accepted: this.#accepted,
      droppedOldest: this.#droppedOldest,
      alerts: this.#alerts,
      suppressed: this.#suppressed,
    };
  }

  submit(reading: unknown): SubmitResult {
    let droppedOldest = 0;
    if (this.#queue.length >= this.#capacity) {
      this.#queue.shift();
      this.#droppedOldest += 1;
      droppedOldest = 1;
    }
    this.#queue.push(reading);
    this.#accepted += 1;
    return { accepted: true, queued: this.#queue.length, droppedOldest };
  }

  process(nowMs: number): ProcessResult {
    const queued = this.#queue;
    this.#queue = [];
    const classifications: Classification[] = [];
    const alerts: Alert[] = [];
    let suppressed = 0;

    for (const reading of queued) {
      const classification = classifyReading(reading, this.#profile);
      classifications.push(classification);
      if (classification.kind === "fresh") continue;
      const candidate =
        reading !== null && typeof reading === "object" && typeof (reading as Record<string, unknown>).candidateId === "string"
          ? ((reading as Record<string, unknown>).candidateId as string)
          : "service";
      const key = `${classification.kind}:${candidate}`;
      const last = this.#lastAlertMs.get(key);
      if (last !== undefined && nowMs - last < this.#cooldownMs) {
        suppressed += 1;
        continue;
      }
      this.#lastAlertMs.set(key, nowMs);
      alerts.push({ key, kind: classification.kind, id: classification.id, action: classification.action });
    }

    this.#alerts += alerts.length;
    this.#suppressed += suppressed;
    return { classifications, alerts, suppressed };
  }
}
