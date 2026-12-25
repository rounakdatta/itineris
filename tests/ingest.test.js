// @vitest-environment node
//
// An original outlives its photo on purpose: deleting from the journal must
// never destroy the only copy. So one can be there already when the same file
// comes up again, and what happens to it then is the point of this file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { idOf, ingestMedia } from "../server/ingest.js";

// Every one of them is a process of its own (see server/apart.js).
vi.setConfig({ testTimeout: 30_000 });
let dir, sent, n = 0;
beforeEach(async () => { [dir, sent] = await Promise.all(["ingest", "sent"].map((d) => mkdtemp(path.join(os.tmpdir(), `itineris-${d}-`)))); });
afterEach(() => Promise.all([dir, sent].map((d) => rm(d, { recursive: true, force: true }))));
const uid = "a".repeat(16);
const add = async (buf, name) => {
  const file = path.join(sent, String(n++));
  await writeFile(file, buf);
  return ingestMedia({ path: file, name, type: "", id: idOf(buf) }, { dataDir: dir, email: "t@example.com", uid });
};
const original = (buf, ext) => path.join(dir, "originals", uid, `${idOf(buf).slice(1)}${ext}`);
const leave = async (file, bytes) => { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, bytes); await utimes(file, 1, 1); };
const jpg = await sharp({ create: { width: 80, height: 60, channels: 3, background: "#2a6" } }).jpeg().toBuffer();
const words = Buffer.from("this is not a video");

describe("the original that was kept", () => {
  it("a photo added again is made again, and its original is left as it is", async () => {
    await leave(original(jpg, ".jpg"), jpg);
    const m = await add(jpg, "a.jpg");
    expect(m).toMatchObject({ id: idOf(jpg), media: { type: "photo", w: 80, h: 60 } });
    expect(await readdir(path.join(dir, "media", uid))).toHaveLength(3);
    expect((await stat(original(jpg, ".jpg"))).mtimeMs).toBe(1000);
  });

  it("...unless it was cut short: then it is made whole", async () => {
    await leave(original(jpg, ".jpg"), jpg.subarray(0, 40));
    await add(jpg, "a.jpg");
    expect((await readFile(original(jpg, ".jpg"))).equals(jpg)).toBe(true);
  });

  it("a video that comes to nothing leaves nothing behind, and takes nothing away", async () => {
    await expect(add(words, "a.mp4")).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
    await leave(original(words, ".mp4"), words);
    await expect(add(words, "a.mp4")).rejects.toThrow();
    expect(await readdir(path.join(dir, "originals", uid))).toHaveLength(1);
  });
});

describe("what is opened at all", () => {
  it("every kind of photo a camera or a phone writes", async () => {
    const plain = sharp({ create: { width: 80, height: 60, channels: 3, background: "#2a6" } });
    for (const kind of ["jpeg", "png", "webp", "avif", "gif", "tiff"]) {
      expect(await add(await plain.clone()[kind]().toBuffer(), `a.${kind}`), kind).toMatchObject({ media: { type: "photo", w: 80, h: 60 } });
    }
  });

  // An SVG is instructions, read by a library that has been talked into worse.
  it("...and not a drawing that calls itself one", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60"/></svg>');
    for (const name of ["a.svg", "a.jpg"]) await expect(add(svg, name), name).rejects.toThrow(/unsupported image/);
    expect(await readdir(dir)).toEqual([]);
  });

  // A few bytes can say they are any size. Interlaced, all of it is needed at once.
  it("...nor one that says it is larger than anything anybody took", async () => {
    const png = await sharp({ create: { width: 80, height: 60, channels: 3, background: "#2a6" } }).png({ progressive: true }).toBuffer();
    png.writeUInt32BE(16000, 16); png.writeUInt32BE(16000, 20); png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    await expect(add(png, "a.png")).rejects.toThrow("this is too large to open here");
    expect(await readdir(dir)).toEqual([]);
  });

  it("a camera has a name, and not a book", async () => {
    const m = await add(await sharp({ create: { width: 80, height: 60, channels: 3, background: "#2a6" } }).withExif({ IFD0: { Make: "x".repeat(50_000) } }).webp().toBuffer(), "a.webp");
    expect(m.camera).toBe("x".repeat(100));
  });

  it("when and where it was taken is read whatever kind of photo it is, and does not travel on", async () => {
    const taken = sharp({ create: { width: 80, height: 60, channels: 3, background: "#2a6" } })
      .withExif({ IFD0: { Make: "Google", Model: "Pixel 10" }, IFD2: { DateTimeOriginal: "2026:03:14 08:40:12", OffsetTimeOriginal: "+08:00" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "1/1 16/1 49/1", GPSLongitudeRef: "E", GPSLongitude: "103/1 50/1 41/1" } });
    for (const kind of ["jpeg", "png", "webp", "avif"]) {
      const m = await add(await taken.clone()[kind]().toBuffer(), `a.${kind}`);
      expect(m, kind).toMatchObject({ t: "2026-03-14T08:40:12+08:00", tz: "exif", camera: "Google Pixel 10" });
      expect([m.lat, m.lng].map((x) => x.toFixed(3)), kind).toEqual(["1.280", "103.845"]);
      for (const f of ["src", "medium", "thumb"]) expect((await sharp(path.join(dir, m.media[f])).metadata()).exif, `${kind} ${f}`).toBeUndefined();
    }
  });
});
