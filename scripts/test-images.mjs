// The two images, started the way the chart starts them: not root, a read-only
// disk with /tmp to write to, no capabilities, and one volume between them. The
// other harnesses run the same code on this machine's nginx, sharp and ffmpeg and
// say nothing about the ones that ship. Needs docker, so CI runs it.
//
//   node scripts/test-images.mjs <site image> <creator image>
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import sharp from "sharp";

const [SITE, CREATOR] = process.argv.slice(2);
const docker = (...args) => execFileSync("docker", args, { maxBuffer: 64 << 20 });
const volume = mkdtempSync(path.join(tmpdir(), "itineris-pvc-"));
for (const d of ["", "data", "media"]) { mkdirSync(path.join(volume, d), { recursive: true }); chmodSync(path.join(volume, d), 0o777); }

let failed = 0;
const ok = (what, cond, extra = "") => { if (!cond) failed++; console.log(`${cond ? "  ok  " : "  FAIL"}  ${what}${extra ? `  ${extra}` : ""}`); };
const POD = ["--read-only", "--tmpfs", "/tmp", "--user", "101:101", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"];
const start = (name, port, image, ...more) => docker("run", "-d", "--name", name, "-p", `127.0.0.1:${port}:8080`, ...POD, ...more, image);
const up = async (url) => { for (let i = 0; i < 60; i++) { try { if ((await fetch(url)).ok) return true; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); } return false; };

const site = "http://127.0.0.1:8180", creator = "http://127.0.0.1:8181/creator";
try {
  start("itineris-creator", 8181, CREATOR, "-v", `${volume}:/srv/itineris`, "--memory", "2g", "--memory-swap", "2g");
  ok("the creator starts", await up(`${creator}/healthz`));
  start("itineris-site", 8180, SITE, "-v", `${volume}/data:/usr/share/nginx/html/data:ro`, "-v", `${volume}/media:/usr/share/nginx/html/media:ro`);
  ok("the site starts", await up(`${site}/healthz`));

  // Without Google configured it believes the proxy in front of it; here, this.
  const me = { "remote-email": "somebody@example.com" };
  const send = async (name, type, bytes) => {
    const body = new FormData(); body.append("files", new Blob([bytes], { type }), name);
    const r = await fetch(`${creator}/api/upload`, { method: "POST", headers: me, body });
    return { status: r.status, ...(await r.json()) };
  };
  const photo = await send("a.jpg", "image/jpeg", await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#2a6" } }).jpeg().toBuffer());
  ok("its sharp takes a photo", photo.created?.[0]?.media.w === 1200, JSON.stringify(photo.errors));
  const svg = await send("a.jpg", "image/jpeg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'));
  ok("...and not a drawing that calls itself one", svg.status === 422, JSON.stringify(svg.errors));
  const huge = await sharp({ create: { width: 80, height: 60, channels: 3, background: "#2a6" } }).png({ progressive: true }).toBuffer();
  huge.writeUInt32BE(16000, 16); huge.writeUInt32BE(16000, 20); huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
  const big = await send("a.png", "image/png", huge);
  ok("...nor one that asks for more memory than it may have", big.status === 422 && /too large to open/.test(big.errors[0].error), JSON.stringify(big.errors));
  docker("exec", "itineris-creator", "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=10", "-pix_fmt", "yuv420p", "/tmp/clip.mp4");
  const clip = await send("clip.mp4", "video/mp4", docker("exec", "itineris-creator", "cat", "/tmp/clip.mp4"));
  ok("its ffmpeg takes a video", clip.created?.[0]?.media.type === "video", JSON.stringify(clip.errors));
  const list = await send("list.mp4", "video/mp4", Buffer.from("ffconcat version 1.0\nfile clip.mp4\n"));
  ok("...and not a list of other files", list.status === 422 && /whitelist/.test(list.errors[0].error), JSON.stringify(list.errors));

  const r = await fetch(`${creator}/api/galleries`, { method: "POST", headers: { ...me, "content-type": "application/json" }, body: JSON.stringify({ title: "Two <days> & a night", momentIds: [photo.created[0].id] }) });
  const gallery = await r.json();
  let page = "", picture = null;
  for (let i = 0; i < 40 && !picture; i++) {
    page = await (await fetch(`${site}/g/${gallery.id}`)).text();
    picture = page.match(/og:image" content="([^"]+)"/)?.[1] ?? null;
    if (!picture) await new Promise((r) => setTimeout(r, 250));
  }
  ok("the site puts a gallery's own words in the page", page.includes("<title>Two &#60;days&#62; &#38; a night</title>"), page.match(/<title>.*<\/title>/)?.[0]);
  const card = picture ? await fetch(picture) : null;
  ok("...and serves its picture", card?.status === 200 && card.headers.get("content-type") === "image/jpeg", picture);
  const app = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  ok("...and the app itself", !!app && (await fetch(site + app)).status === 200, app);
} catch (e) {
  ok(e.message.split("\n")[0], false);
}
for (const name of ["itineris-creator", "itineris-site"]) {
  if (failed) try { console.log(`--- ${name}\n${execFileSync("sh", ["-c", `docker logs --tail 40 ${name} 2>&1`])}`); } catch { /* never started */ }
  try { docker("rm", "-f", name); } catch { /* never started */ }
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
