import { readFileSync } from "node:fs";
import { classifyReading } from "./classify.ts";
import { listCountries, PackError, readingProfile } from "./packs.ts";
import { HiringOpsSentinel } from "./sentinel.ts";

const USAGE = "usage: node src/cli.ts <country> <readings.json>";

function fail(message: string): number {
  console.error(message);
  return 2;
}

function main(argv: string[]): number {
  const [country, readingsPath] = argv;
  if (!country || !readingsPath) return fail(`Missing arguments. Next: ${USAGE}`);

  let profile;
  try {
    profile = readingProfile(country);
  } catch (error) {
    if (error instanceof PackError) return fail(`${error.message} (packs: ${listCountries().join(", ")})`);
    throw error;
  }

  let readings: unknown[];
  try {
    const parsed: unknown = JSON.parse(readFileSync(readingsPath, "utf8"));
    if (!Array.isArray(parsed)) return fail(`readings.json must hold a JSON array. Next: pass [{...}, {...}].`);
    readings = parsed;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return fail(`Could not read ${readingsPath}: ${why}. Next: pass an existing JSON file of readings.`);
  }

  const sentinel = new HiringOpsSentinel({ profile, capacity: Math.max(1, readings.length) });
  for (const reading of readings) sentinel.submit(reading);
  const result = sentinel.process(Date.now());

  const output = {
    country: country.trim().toLowerCase(),
    profile,
    classifications: readings.map((reading) => classifyReading(reading, profile)),
    alerts: result.alerts,
    suppressed: result.suppressed,
  };
  console.log(JSON.stringify(output, null, 2));
  return 0;
}

process.exitCode = main(process.argv.slice(2));
