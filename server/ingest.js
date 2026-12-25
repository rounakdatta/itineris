import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import exifr from "exifr";
import { localIso } from "./time.js";
import { isVideo, probe, posterFrame, transcode, carriesTags, stripTags, videoTime, MAX_VIDEO_SECONDS, VIDEO_MAX_EDGE } from "./video.js";

// One small pod, occasional bursts of very large phone photos: trade throughput
// for a bounded peak. Single libvips thread, no operation cache.
sharp.concurrency(1);
sharp.cache(false);

// Anybody with a Google account can send a file here, so what opens one is kept
// short: what cameras and phones write. Left to itself sharp also reads SVG,
// which is a program for drawing a picture more than it is a picture.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({ operation: ["Jpeg", "Png", "Webp", "Heif", "Nsgif", "Tiff"].map((kind) => `VipsForeignLoad${kind}`) });

export const LARGE = 1600;
export const MEDIUM = 960;   // what a phone actually displays; a quarter of the bytes of LARGE
export const THUMB = 400;

const exists = (p) => access(p).then(() => true, () => false);

// Read EXIF as RAW strings. exifr's default `reviveValues` would turn
// DateTimeOriginal into a JS Date interpreted in the SERVER's zone, destroying
// exactly the local-time information we need to keep.
async function readExif(buf) {
  let tags = {};
  try {
    tags = (await exifr.parse(buf, {
      reviveValues: false, translateKeys: true, translateValues: false,
      // Names AND codes: if the dictionary lacks OffsetTimeOriginal, the code still gets picked.
      pick: ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal", "OffsetTime", "Make", "Model", 0x9011, 0x9010],
    })) ?? {};
  } catch { /* not a JPEG/HEIC with EXIF; fine */ }
  let gps = null;
  try { gps = (await exifr.gps(buf)) ?? null; } catch { /* no GPS */ }
  return {
    dateTimeOriginal: tags.DateTimeOriginal ?? tags.CreateDate ?? null,
    // 0x9011 / 0x9010 in case the dictionary lacks the name.
    offsetTimeOriginal: tags.OffsetTimeOriginal ?? tags[36881] ?? tags.OffsetTime ?? tags[36880] ?? null,
    lat: Number.isFinite(gps?.latitude) ? gps.latitude : null,
    lng: Number.isFinite(gps?.longitude) ? gps.longitude : null,
    camera: [tags.Make, tags.Model].filter(Boolean).join(" ").trim() || null,
  };
}

// A file is called after the bytes in it: the same one is the same photo, and
// what is made of it can be cached for ever, because it can never change meaning.
export const idFrom = (hash) => `p${hash.digest("hex").slice(0, 16)}`;
export const idOf = (buf) => idFrom(createHash("sha256").update(buf));

// One uploaded file -> what it needs on disk, and its moment. Photo or video, by
// what the phone said it was and by the file's name. Whether it is here already
// is for the library to say, and not for the disk: an original outlives its
// photo on purpose, and taking it for the photo made one that was deleted and
// added again "already here", and nowhere to be seen.
// `file` is what server/receive.js hands over: { path, name, type, id }.
export const ingestMedia = (file, opts) => (isVideo(file.name, file.type) ? ingestVideo(file, opts) : ingestPhoto(file, opts));

// Where one person's files live. The public half goes by a name of its own (see
// Store.shelf): it is in the address of every photo they publish.
const homes = ({ uid, shelf = uid }) => ({ media: `media/${shelf}`, originals: `originals/${uid}` });

// The original, kept. One that is there already is left alone. True when it was
// not, and this one took its place.
async function keep(file, from) {
  if ((await stat(file).catch(() => null))?.size === (await stat(from)).size) return false;
  await mkdir(path.dirname(file), { recursive: true });
  await rename(from, file);
  return true;
}

// A few bytes can say they are a picture of any size, and are given the memory
// for it, more than this process has. So: as much as the widest panorama a phone
// makes, in 16 bits, or one frame of 8K. A plain JPEG needs next to nothing
// however large it is, because it is read a strip at a time.
const MOST = { bytes: 420e6, frame: 36e6 };
const DEPTH = { uchar: 1, char: 1, ushort: 2, short: 2, uint: 4, int: 4, float: 4, complex: 8, double: 8, dpcomplex: 16 };
async function fits(buf) {
  const { width, height, channels, depth, format, isProgressive } = await sharp(buf, { failOn: "none" }).metadata();
  if (format === "jpeg" && !isProgressive) return;
  if (buf.length + width * height * channels * (DEPTH[depth] ?? 1) * (isProgressive ? 2 : 1) > MOST.bytes) throw new Error("this photo is too large to open here");
}

// The three photo tiers from any raster buffer (a photo, or a video's poster frame).
// `home` is the owner's media folder: two people who upload the same bytes must
// not share one derivative, or the first to delete breaks the other's gallery.
async function tiers(buf, dataDir, hash, home) {
  const base = sharp(buf, { failOn: "none" });
  const large = await base.clone().rotate().resize({ width: LARGE, height: LARGE, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const medium = await base.clone().rotate().resize({ width: MEDIUM, height: MEDIUM, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  const thumb = await base.clone().rotate().resize({ width: THUMB, height: THUMB, fit: "inside", withoutEnlargement: true }).webp({ quality: 74 }).toBuffer();
  await mkdir(path.join(dataDir, home), { recursive: true });
  const rel = { large: `${home}/${hash}-${LARGE}.webp`, medium: `${home}/${hash}-${MEDIUM}.webp`, thumb: `${home}/${hash}-${THUMB}.webp` };
  await writeFile(path.join(dataDir, rel.large), large.data);
  await writeFile(path.join(dataDir, rel.medium), medium);
  await writeFile(path.join(dataDir, rel.thumb), thumb);
  return { ...rel, w: large.info.width, h: large.info.height };
}

// One uploaded video -> the original kept, an H.264 copy every browser plays,
// a poster frame in the photo tiers, and a moment whose media.type is "video".
async function ingestVideo({ path: from, name: filename, id }, { dataDir, email, ...who }) {
  const home = homes(who), hash = id.slice(1);
  const ext = (path.extname(filename || "").toLowerCase().replace(/[^a-z0-9.]/g, "") || ".mp4").slice(0, 8);
  const originalRel = `${home.originals}/${hash}${ext}`;
  const originalAbs = path.join(dataDir, originalRel);
  const written = await keep(originalAbs, from);
  const tmp = await mkdtemp(path.join(os.tmpdir(), "itineris-video-"));
  try {
    const info = await probe(originalAbs);
    if (!info.width || !info.height) throw new Error("not a video we can read");
    if (info.width * info.height > MOST.frame) throw new Error("this video is larger than 8K");
    if (info.duration && info.duration > MAX_VIDEO_SECONDS) throw new Error(`video is ${Math.round(info.duration)} s long; the limit is ${MAX_VIDEO_SECONDS} s`);
    const poster = await tiers(await posterFrame(originalAbs, info.duration), dataDir, hash, home.media);
    const srcRel = `${home.media}/${hash}-${VIDEO_MAX_EDGE}.mp4`;
    const tmpOut = path.join(tmp, "out.mp4");
    await transcode(originalAbs, tmpOut);
    await rename(tmpOut, path.join(dataDir, srcRel)).catch(async () => { await writeFile(path.join(dataDir, srcRel), await readFile(tmpOut)); });
    const scale = Math.min(1, VIDEO_MAX_EDGE / Math.max(info.width, info.height));
    const w = Math.round(info.width * scale), h = Math.round(info.height * scale);
    const when = videoTime(info);
    const t = when?.t ?? localIso({}).t, tz = when?.tz ?? "unknown";
    return {
      id, t, tz,
      lat: info.gps?.lat ?? null, lng: info.gps?.lng ?? null,
      place: "", caption: "", tags: [],
      media: { type: "video", src: srcRel, w, h, poster: poster.large, medium: poster.medium, thumb: poster.thumb, duration: info.duration, original: originalRel },
      camera: null,
      uploadedBy: email, uploadedAt: new Date().toISOString(), filename: path.basename(filename || ""),
    };
  } catch (e) {
    if (written) await unlink(originalAbs).catch(() => {});   // nothing came of it; one that was kept before stays
    throw e;
  } finally { await rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}

// One uploaded photo -> the original kept, the three tiers, and a moment.
async function ingestPhoto({ path: from, name: filename, id }, { dataDir, email, ...who }) {
  const home = homes(who), hash = id.slice(1);
  const ext = (path.extname(filename || "").toLowerCase().replace(/[^a-z0-9.]/g, "") || ".jpg").slice(0, 8);
  const originalRel = `${home.originals}/${hash}${ext}`;
  const largeRel = `${home.media}/${hash}-${LARGE}.webp`;
  const mediumRel = `${home.media}/${hash}-${MEDIUM}.webp`;
  const thumbRel = `${home.media}/${hash}-${THUMB}.webp`;

  const buf = await readFile(from);
  await fits(buf);
  const exif = await readExif(buf);
  const { t, tz } = localIso(exif);

  // rotate() applies the EXIF orientation and drops the tag; the WebP encoder
  // writes no EXIF at all unless asked, so derivatives carry no GPS, no camera
  // serial, nothing -- the public copies are clean by construction.
  const base = sharp(buf, { failOn: "none" });
  const large = await base.clone().rotate()
    .resize({ width: LARGE, height: LARGE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const medium = await base.clone().rotate()
    .resize({ width: MEDIUM, height: MEDIUM, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80 }).toBuffer();
  const thumb = await base.clone().rotate()
    .resize({ width: THUMB, height: THUMB, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 74 }).toBuffer();

  await keep(path.join(dataDir, originalRel), from);
  await mkdir(path.join(dataDir, home.media), { recursive: true });
  await writeFile(path.join(dataDir, largeRel), large.data);
  await writeFile(path.join(dataDir, mediumRel), medium);
  await writeFile(path.join(dataDir, thumbRel), thumb);

  return {
    id, t, tz,
    lat: exif.lat, lng: exif.lng,
    place: "", caption: "", tags: [],
    media: { type: "photo", src: largeRel, w: large.info.width, h: large.info.height, medium: mediumRel, thumb: thumbRel, original: originalRel },
    camera: exif.camera,
    uploadedBy: email, uploadedAt: new Date().toISOString(), filename: path.basename(filename || ""),
  };
}

// 0.5.0 added the 960 px copy phones actually display. Photos from before it
// get theirs here, one at a time in the background, from the original when it
// is still around (else from the 1600 px copy). Idempotent: a restart resumes.
export async function backfillMedium(lib, dataDir) {
  const todo = (await lib.moments()).filter((m) => m.media?.type === "photo" && !m.media.medium && m.media.src);
  const made = new Map();
  for (const m of todo) {
    const rel = m.media.src.replace(/(-\d+)?\.webp$/, `-${MEDIUM}.webp`);
    if (rel === m.media.src) continue;
    if (!(await exists(path.join(dataDir, rel)))) {
      const from = m.media.original && (await exists(path.join(dataDir, m.media.original))) ? m.media.original : m.media.src;
      if (!(await exists(path.join(dataDir, from)))) continue;
      try {
        const buf = await sharp(path.join(dataDir, from), { failOn: "none" }).rotate()
          .resize({ width: MEDIUM, height: MEDIUM, fit: "inside", withoutEnlargement: true })
          .webp({ quality: 80 }).toBuffer();
        await writeFile(path.join(dataDir, rel), buf);
      } catch (e) { console.error(`backfill ${m.id}: ${e.message}`); continue; }
    }
    made.set(m.id, rel);
  }
  if (made.size) await lib.updateMoments((ms) => ms.map((x) => (made.has(x.id) && !x.media.medium ? { ...x, media: { ...x.media, medium: made.get(x.id) } } : x)));
  return made.size;
}

// Until 0.27 the video a gallery shows still carried what the camera had written
// into it, the exact spot included, whatever its owner had since said about the
// place. Looked at again at every start, because it costs next to nothing.
export async function quietVideos(lib, dataDir) {
  let n = 0;
  for (const m of await lib.moments()) {
    if (m.media?.type !== "video" || !m.media.src) continue;
    const file = path.join(dataDir, m.media.src);
    try { if ((await exists(file)) && (await carriesTags(file))) { await stripTags(file); n++; } }
    catch (e) { console.error(`video ${m.id}: ${e.message}`); }
  }
  return n;
}
