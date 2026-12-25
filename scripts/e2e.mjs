// The real thing in a real browser: the built site behind the image's own
// nginx, the creator's server on a real disk, and a phone or a desk in front
// of it. Every part stands alone (see lib/world.mjs), so one can be run by
// name, and one that breaks does not take the rest with it.
//
//   npm run build && npm run build:admin
//   npm run test:e2e                     all of it
//   npm run test:e2e -- story google     two of them
//
// Pictures land in $SCRATCH/shots.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { launch, resolveBrowserEnv } from "./browser.mjs";
import { world } from "./lib/world.mjs";
import * as viewer from "./e2e/viewer.mjs";
import * as creator from "./e2e/creator.mjs";
import * as device from "./e2e/device.mjs";

const parts = { ...viewer, ...creator, ...device };
const asked = process.argv.slice(2), unknown = asked.filter((a) => !parts[a]);
if (unknown.length) { console.log(`no such part: ${unknown.join(", ")}\nthere is: ${Object.keys(parts).join(" ")}`); process.exit(2); }

const SCRATCH = process.env.SCRATCH ?? mkdtempSync(path.join(tmpdir(), "itineris-e2e-"));
const shots = path.join(SCRATCH, "shots"); mkdirSync(shots, { recursive: true });
const { browser } = await launch({ env: resolveBrowserEnv(SCRATCH) });
let failed = 0;
const took = [];
for (const name of asked.length ? asked : Object.keys(parts)) {
  console.log(`\n--- ${name} ---`);
  const t0 = Date.now(), problems = [], fine = [], open = [];
  const ok = (what, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "  ok  " : "  FAIL"}  ${what}${extra ? `  ${extra}` : ""}`); };
  const start = async (opts) => { const w = await world({ browser, dir: path.join(SCRATCH, name), shots: path.join(shots, name), problems, ...opts }); open.push(w); return w; };
  try {
    await parts[name]({ ok, start, note: (m) => console.log(`        ${m}`), expect: (re) => fine.push(re) });
  } catch (e) {
    failed++; console.log(`  FAIL  stopped: ${e.message}\n${e.stack?.split("\n").filter((l) => l.includes("/e2e/")).slice(0, 2).join("\n") ?? ""}`);
    for (const w of open) for (const [i, page] of (await w.context.pages()).entries()) await page.screenshot({ path: path.join(shots, `${name}-stopped-${i}.png`) }).catch(() => {});
  }
  for (const w of open) await w.close();
  // Anything the page complained about that this part did not bring about itself.
  for (const p of problems.filter((p) => !fine.some((re) => re.test(p)))) { failed++; console.log(`  FAIL  the page complained: ${p}`); }
  took.push(`${name} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
await browser.close();
console.log(`\n${took.join("  ")}\n${failed ? `${failed} FAILED` : "all passed"}\nshots: ${shots}`);
process.exit(failed ? 1 : 0);
