import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

export interface WatchSource {
  pack: string;
  url: string;
  authority?: string;
  scope?: string;
  checked_on?: string;
  hash?: string | null;
}

export interface WatchLock {
  checked_on?: string;
  sources: WatchSource[];
}

export interface WatchSummary {
  checked: number;
  baselined: number;
  changed: number;
  failed: { url: string; error: string }[];
  changedPacks: string[];
}

export const sourceId = (url: string): string => createHash("sha256").update(url).digest("hex").slice(0, 16);

export function stripHtml(html: string): string[] {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

export const textHash = (lines: string[]): string =>
  createHash("sha256").update(lines.join("\n") + "\n").digest("hex");

function changedLines(oldLines: string[], newLines: string[]): string[] {
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  return [
    ...oldLines.filter((line) => !newSet.has(line)).map((line) => `- ${line}`),
    ...newLines.filter((line) => !oldSet.has(line)).map((line) => `+ ${line}`),
  ].slice(0, 40);
}

/**
 * One watch pass. Baseline sources with no hash; write exactly one dated
 * report per pack that changed; leave everything untouched when nothing
 * changed; catch per-source failures (a dead page never fails the run).
 */
export function runWatch(
  lock: WatchLock,
  fetchFn: (url: string) => string,
  today: string,
  root: string,
): WatchSummary {
  const summary: WatchSummary = { checked: 0, baselined: 0, changed: 0, failed: [], changedPacks: [] };
  const latestPath = join(root, "watch", "latest.json");
  let latest: { generated_on: string | null; packs: Record<string, { latest_change_date: string | null }> } =
    existsSync(latestPath) ? JSON.parse(readFileSync(latestPath, "utf8")) : { generated_on: null, packs: {} };
  let touched = false;

  for (const source of lock.sources) {
    summary.checked += 1;
    const pack = (source.pack || "default").toLowerCase();
    const textPath = join(root, "watch", "text", pack, `${sourceId(source.url)}.txt`);
    let html: string;
    try {
      html = fetchFn(source.url);
    } catch (error) {
      summary.failed.push({ url: source.url, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const lines = stripHtml(html);
    const hash = textHash(lines);

    if (!source.hash) {
      mkdirSync(dirname(textPath), { recursive: true });
      writeFileSync(textPath, lines.join("\n") + "\n");
      source.hash = hash;
      source.checked_on = today;
      summary.baselined += 1;
      touched = true;
      continue;
    }
    if (source.hash === hash) continue;

    const oldLines = existsSync(textPath) ? readFileSync(textPath, "utf8").split("\n").filter(Boolean) : [];
    const reportPath = join(root, "watch", pack, `${today}.json`);
    mkdirSync(dirname(reportPath), { recursive: true });
    const existing = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, "utf8")) : { pack, date: today, changes: [] };
    const changes = (existing.changes as { url: string }[]).filter((change) => change.url !== source.url);
    changes.push({
      url: source.url,
      authority: source.authority ?? "",
      old_hash: source.hash,
      new_hash: hash,
      changed_lines: changedLines(oldLines, lines),
    });
    writeFileSync(reportPath, JSON.stringify({ pack, date: today, changes }, null, 2) + "\n");

    mkdirSync(dirname(textPath), { recursive: true });
    writeFileSync(textPath, lines.join("\n") + "\n");
    source.hash = hash;
    source.checked_on = today;
    latest.packs[pack] = { latest_change_date: today };
    if (!summary.changedPacks.includes(pack)) summary.changedPacks.push(pack);
    summary.changed += 1;
    touched = true;
  }

  if (touched) {
    latest.generated_on = today;
    mkdirSync(dirname(latestPath), { recursive: true });
    writeFileSync(latestPath, JSON.stringify(latest, null, 2) + "\n");
  }
  return summary;
}

function fixtureFetch(fixtureDir: string, today: string, changedFrom: string) {
  return (url: string): string => {
    const id = sourceId(url);
    const changed = join(fixtureDir, `${id}.changed.html`);
    const base = join(fixtureDir, `${id}.html`);
    if (today >= changedFrom && existsSync(changed)) return readFileSync(changed, "utf8");
    if (existsSync(base)) return readFileSync(base, "utf8");
    throw new Error(`fixture not found for ${url} (expected ${id}.html in ${fixtureDir})`);
  };
}

async function fetchPage(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { "user-agent": "hiring-ops-sentinel-watch/1.0" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string): string => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const lockPath = option("--lock", "sources.lock.json");
  const root = option("--root", ".");
  const today = option("--today", new Date().toISOString().slice(0, 10));
  const fixtureDir = option("--fixture-dir", "");

  let lock: WatchLock | null = null;
  try {
    lock = JSON.parse(readFileSync(lockPath, "utf8")) as WatchLock;
    if (!Array.isArray(lock.sources) || lock.sources.length === 0) throw new Error("'sources' must be a non-empty list");
  } catch (error) {
    console.error(`Invalid lock file ${lockPath}: ${error instanceof Error ? error.message : error}. Next: fix sources.lock.json.`);
    process.exitCode = 2;
  }

  if (lock) {
    let fetchFn: (url: string) => string;
    if (fixtureDir) {
      fetchFn = fixtureFetch(fixtureDir, today, option("--changed-from", "2026-12-06"));
    } else {
      const pages = new Map<string, string>();
      const errors = new Map<string, string>();
      for (const source of lock.sources) {
        try {
          pages.set(source.url, await fetchPage(source.url));
        } catch (error) {
          errors.set(source.url, error instanceof Error ? error.message : String(error));
        }
      }
      fetchFn = (url: string): string => {
        const failure = errors.get(url);
        if (failure !== undefined) throw new Error(failure);
        return pages.get(url) ?? "";
      };
    }
    const summary = runWatch(lock, fetchFn, today, root);
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
    console.log(
      `checked=${summary.checked} baselined=${summary.baselined} changed=${summary.changed} failed=${summary.failed.length}`,
    );
    for (const failure of summary.failed) console.log(`FAILED ${failure.url}: ${failure.error}`);
    for (const pack of summary.changedPacks) console.log(`CHANGED pack=${pack} report=watch/${pack}/${today}.json`);
  }
}
