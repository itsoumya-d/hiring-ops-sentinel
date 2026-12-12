import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CountryRule {
  id: string;
  decides: string;
  values: Record<string, number>;
  source_url: string;
  checked_on: string;
}

export interface CountryPack {
  country: string;
  name: string;
  checked_on: string;
  rules: CountryRule[];
}

export interface ReadingProfile {
  timeoutMs: number;
  lateMs: number;
  minScore: number;
  maxScore: number;
}

export class PackError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PackError";
    this.code = code;
  }
}

export const PACKS_DIR = join(import.meta.dirname, "..", "packs");

export function listCountries(root: string = PACKS_DIR): string[] {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const countries: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      readFileSync(join(root, entry.name, "rules.json"), "utf8");
      countries.push(entry.name);
    } catch {
      // a folder without rules.json is not a country pack
    }
  }
  return countries.sort();
}

function requireRuleValue(pack: CountryPack, ruleId: string, key: string): number {
  const rule = pack.rules.find((candidate) => candidate.id === ruleId);
  if (!rule) {
    throw new PackError(
      "MISSING_RULE",
      `Pack '${pack.country}' has no rule '${ruleId}'. Next: add it to packs/${pack.country}/rules.json with its source_url.`,
    );
  }
  const value = rule.values[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new PackError(
      "MALFORMED_RULE",
      `Rule '${ruleId}' in pack '${pack.country}' needs a finite number '${key}'. Next: fix packs/${pack.country}/rules.json.`,
    );
  }
  return value;
}

export function loadPack(country: string = "sg", root: string = PACKS_DIR): CountryPack {
  if (typeof country !== "string" || country.trim().length === 0) {
    throw new PackError("EMPTY_COUNTRY", "country must be a non-empty string. Next: pass e.g. 'sg' or 'us'.");
  }
  const code = country.trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) {
    throw new PackError(
      "MALFORMED_COUNTRY",
      `country must be a two-letter code (got '${country}'). Next: pass e.g. 'sg' or 'us'.`,
    );
  }
  const available = listCountries(root);
  if (!available.includes(code)) {
    throw new PackError(
      "UNKNOWN_COUNTRY",
      available.length > 0
        ? `Unknown country pack '${country}'. Available packs: ${available.join(", ")}. Next: choose one of them.`
        : `Unknown country pack '${country}': no packs found under ${root}. Next: check the packs directory path.`,
    );
  }
  const pack = JSON.parse(readFileSync(join(root, code, "rules.json"), "utf8")) as CountryPack;
  if (!Array.isArray(pack.rules) || pack.rules.length === 0) {
    throw new PackError("EMPTY_PACK", `Pack '${code}' has no rules. Next: add rules with source_url to packs/${code}/rules.json.`);
  }
  return pack;
}

export function readingProfile(country: string = "sg", root: string = PACKS_DIR): ReadingProfile {
  const pack = loadPack(country, root);
  const timeoutMs = requireRuleValue(pack, `${pack.country}-reading-timeout`, "timeoutMs");
  const lateMs = requireRuleValue(pack, `${pack.country}-reading-late-budget`, "lateMs");
  const minScore = requireRuleValue(pack, `${pack.country}-score-range`, "minScore");
  const maxScore = requireRuleValue(pack, `${pack.country}-score-range`, "maxScore");
  if (!(lateMs > 0 && timeoutMs > lateMs && minScore < maxScore)) {
    throw new PackError(
      "INCONSISTENT_RULES",
      `Pack '${pack.country}' budgets are inconsistent (need 0 < lateMs < timeoutMs and minScore < maxScore). Next: fix packs/${pack.country}/rules.json.`,
    );
  }
  return { timeoutMs, lateMs, minScore, maxScore };
}
