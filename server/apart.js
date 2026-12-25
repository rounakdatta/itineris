// Opening what somebody sent, in a process of its own that gets so much memory
// and no more.
//
// Two kilobytes can say they are a picture, or a video, that takes two gigabytes
// to open. In here that took the server down with it, for everybody who was using
// it. Out there it is one file that does not open.
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

// In kB. The hungriest ordinary file, a 4K clip in ten bits, takes 490 MB of it.
// The system holds them to it and not this process, which may be busy, and would
// look up when it is already too late.
const MOST = 600_000;

export function run(cmd, args, { timeout = 15 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn("sh", ["-c", 'ulimit -d "$0"; exec "$@"', String(MOST), cmd, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    // After the people who are waiting for a page.
    try { os.setPriority(p.pid, 10); } catch { /* not ours to say here */ }
    const out = [], err = []; let size = 0;
    const stop = (why) => { p.kill("SIGKILL"); reject(new Error(why)); };
    const late = setTimeout(stop, timeout, "this takes too long to open here");
    p.stdout.on("data", (d) => { if ((size += d.length) > 1e6) stop(`${cmd} had too much to say`); else out.push(d); });
    p.stderr.on("data", (d) => { err.push(d); if (err.length > 200) err.shift(); });
    p.on("error", (e) => { clearTimeout(late); reject(new Error(`${cmd}: ${e.message}`)); });
    p.on("close", (code, signal) => {
      clearTimeout(late);
      if (code === 0) return resolve(Buffer.concat(out).toString("utf8"));
      const said = Buffer.concat(err).toString("utf8").trim();
      reject(new Error(signal || /memory|allocat/i.test(said) ? "this is too large to open here" : `${cmd} exited ${code}: ${said.split("\n").slice(-3).join(" | ").slice(0, 400)}`));
    });
  });
}

// One photo, in the sizes that are shown: `sizes` is [[longest edge, quality], …],
// largest first, and each lands at <to>-<edge>.webp. -> { w, h } of the largest,
// and what the camera wrote (see photo.js).
//
// jitless: what node sets aside for compiling code would count as most of the
// memory it is allowed here, and there is hardly any code to compile.
const PHOTO = path.join(import.meta.dirname, "photo.js");
export async function openPhoto(file, to, sizes) {
  const said = JSON.parse(await run(process.execPath, ["--jitless", PHOTO, file, to, JSON.stringify(sizes)], { timeout: 45_000 }));
  if (said.error) throw new Error(said.error);
  return said;
}
