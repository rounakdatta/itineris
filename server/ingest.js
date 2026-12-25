import { createHash } from "node:crypto";
import { access, mkdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { localIso } from "./time.js";
import { openPhoto } from "./apart.js";
import { isVideo, probe, posterFrame, transcode, carriesTags, stripTags, videoTime, MAX_VIDEO_SECONDS, VIDEO_MAX_EDGE } from "./video.js";

export const LARGE = 1600;
export const MEDIUM = 960;   // what a phone actually displays; a quarter of the bytes of LARGE
export const THUMB = 400;
const SIZES = [[LARGE, 82], [MEDIUM, 80], [THUMB, 74]];

const exists = (p) => access(p).then(() => true, () => false);

// A file is called after the bytes in it: the same one is the same photo, and
// what is made of it can be cached for ever, because it can never change meaning.
export const idFrom = (hash) => `p${hash.digest("hex").slice(0, 16)}`;
export const idOf = (buf) => idFrom(createHash("sha256").update(buf));

// The original, kept. One that is there already is left alone, unless it was cut
// short.
async function keep(file, from) {
  if ((await stat(file).catch(() => null))?.size === (await stat(from)).size) return;
  await mkdir(path.dirname(file), { recursive: true });
  await rename(from, file);
}

// One uploaded file -> what it needs on disk, and its moment. Photo or video, by
// what the phone said it was and by the file's name. Whether it is here already
// is for the library to say, and not for the disk: an original outlives its
// photo on purpose, and taking it for the photo made one that was deleted and
// added again "already here", and nowhere to be seen.
//
// `file` is what server/receive.js hands over. What is made of it lands beside it,
// and moves to where it stays when all of it has worked: a file that comes to
// nothing leaves nothing behind.
//
// `shelf` is the folder of the public half, and has a name of its own (see
// Store.shelf): it is in the address of every photo somebody publishes. Per person,
// because two who upload the same bytes must not share one copy, or the first to
// delete breaks the other's gallery.
export async function ingestMedia({ path: file, name, type, id }, { dataDir, email, uid, shelf = uid }) {
  const hash = id.slice(1), video = isVideo(name, type);
  const { t, tz, lat, lng, camera, ...seen } = await (video ? takeVideo : takePhoto)(file);

  const ext = (path.extname(name || "").toLowerCase().replace(/[^a-z0-9.]/g, "") || (video ? ".mp4" : ".jpg")).slice(0, 8);
  const original = `originals/${uid}/${hash}${ext}`;
  await keep(path.join(dataDir, original), file);
  await mkdir(path.join(dataDir, "media", shelf), { recursive: true });
  const put = async (what) => { const at = `media/${shelf}/${hash}-${what}`; await rename(`${file}-${what}`, path.join(dataDir, at)); return at; };
  const [large, medium, thumb] = [await put(`${LARGE}.webp`), await put(`${MEDIUM}.webp`), await put(`${THUMB}.webp`)];
  return {
    id, t, tz, lat, lng,
    place: "", caption: "", tags: [],
    media: { type: video ? "video" : "photo", src: video ? await put(`${VIDEO_MAX_EDGE}.mp4`) : large, ...seen, ...(video ? { poster: large } : {}), medium, thumb, original },
    camera,
    uploadedBy: email, uploadedAt: new Date().toISOString(), filename: path.basename(name || ""),
  };
}

// A photo in the three sizes.
async function takePhoto(file) {
  const { w, h, ...exif } = await openPhoto(file, file, SIZES);
  return { ...localIso(exif), lat: exif.lat ?? null, lng: exif.lng ?? null, camera: exif.camera ?? null, w, h };
}

// A video as an H.264 copy every browser plays, and a frame of it in the same
// three sizes.
async function takeVideo(file) {
  const info = await probe(file);
  if (!info.width || !info.height) throw new Error("not a video we can read");
  if (info.width * info.height > 36e6) throw new Error("this video is larger than 8K");
  if (info.duration && info.duration > MAX_VIDEO_SECONDS) throw new Error(`video is ${Math.round(info.duration)} s long; the limit is ${MAX_VIDEO_SECONDS} s`);
  await posterFrame(file, info.duration, `${file}.png`, { maxEdge: LARGE });
  await openPhoto(`${file}.png`, file, SIZES);
  await transcode(file, `${file}-${VIDEO_MAX_EDGE}.mp4`);
  const scale = Math.min(1, VIDEO_MAX_EDGE / Math.max(info.width, info.height)), when = videoTime(info);
  return {
    t: when?.t ?? localIso({}).t, tz: when?.tz ?? "unknown",
    lat: info.gps?.lat ?? null, lng: info.gps?.lng ?? null, camera: null,
    w: Math.round(info.width * scale), h: Math.round(info.height * scale), duration: info.duration,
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
      try { await openPhoto(path.join(dataDir, from), path.join(dataDir, rel.slice(0, -`-${MEDIUM}.webp`.length)), SIZES.slice(1, 2)); }
      catch (e) { console.error(`backfill ${m.id}: ${e.message}`); continue; }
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
