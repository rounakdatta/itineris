// The picture on a link to the site itself: a photograph of the sign-in page,
// without its button, so what somebody is shown is what they get.
//
//   npm run build:admin && node scripts/make-card.mjs
//
// The output is committed (public/og-card.jpg), like the icons; run it again
// when that page changes its looks. A gallery's own link has a card of its own
// photos instead, see server/preview.js.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { launch, resolveBrowserEnv, sleep } from "./browser.mjs";

const ROOT = path.resolve(import.meta.dirname, ".."), PORT = 4361, URL_ = `http://127.0.0.1:${PORT}/creator/`;
const scratch = mkdtempSync(path.join(tmpdir(), "itineris-card-"));
const server = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, stdio: "ignore", env: {
  ...process.env, ITINERIS_PORT: String(PORT), ITINERIS_DATA_DIR: scratch, ITINERIS_SEED_DIR: "", ITINERIS_CREATOR_UI_DIR: "dist-admin",
  ITINERIS_GOOGLE_CLIENT_ID: "card", ITINERIS_GOOGLE_CLIENT_SECRET: "card",   // any will do: it only has to offer the way in
} });
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${URL_}healthz`)).ok) break; } catch { /* starting */ } await sleep(100); }
  const opened = await launch({ width: 1200, height: 630, mobile: false, env: resolveBrowserEnv(scratch) });
  browser = opened.browser;
  const { page } = opened;
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.goto(URL_, { waitUntil: "networkidle0" });
  // Bigger words than the page has: this is looked at the width of a thumb.
  await page.addStyleTag({ content: `
    .go, .fine { display: none !important; }
    .hello { grid-template: minmax(0, 1fr) / 476px minmax(0, 1fr) !important; }
    .say { padding: 40px 34px 46px 50px !important; }
    .name { font-size: 38px !important; gap: 12px !important; } .name .mark { width: auto !important; height: 70px !important; }
    h1 { font-size: 84px !important; } .about { font-size: 30px !important; margin-top: 22px !important; }` });
  await page.evaluate(() => { window.dispatchEvent(new Event("resize")); return document.fonts.ready; });
  await sleep(1500);
  const jpeg = await sharp(await page.screenshot()).resize(1200, 630).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
  writeFileSync(path.join(ROOT, "public/og-card.jpg"), jpeg);
  console.log(`public/og-card.jpg  ${Math.round(jpeg.length / 1024)} KB`);
} finally {
  await browser?.close(); server.kill();
  rmSync(scratch, { recursive: true, force: true });
}
