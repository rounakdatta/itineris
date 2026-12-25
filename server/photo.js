// One photo, opened by a process that does nothing else (see apart.js):
//
//   node server/photo.js <file> <to> [[1600,82],[960,80],[400,74]]
//
// It leaves <to>-1600.webp and the others, and says on one line of JSON how large
// it came out and what the camera wrote into it, or what is wrong with it.
import exifr from "exifr";
import sharp from "sharp";

// One small pod, occasional bursts of very large phone photos: trade throughput
// for a bounded peak. Single libvips thread, no operation cache.
sharp.concurrency(1);
sharp.cache(false);

// Anybody with a Google account can send a file here, so what opens one is kept
// short: what cameras and phones write. Left to itself sharp also reads SVG,
// which is a program for drawing a picture more than it is a picture.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({ operation: ["Jpeg", "Png", "Webp", "Heif", "Nsgif", "Tiff"].map((kind) => `VipsForeignLoad${kind}`) });

// Read EXIF as RAW strings. exifr's default `reviveValues` would turn
// DateTimeOriginal into a JS Date interpreted in the SERVER's zone, destroying
// exactly the local-time information we need to keep.
async function readExif(exif) {
  // The block sharp found, and not the file: looking for it by itself, exifr can
  // be sent round in circles by one that is made for it.
  if (!exif || exif.length > 1e6) return {};
  const block = exif.subarray(0, 6).toString("latin1") === "Exif\0\0" ? exif.subarray(6) : exif;
  let tags = {};
  try {
    tags = (await exifr.parse(block, {
      reviveValues: false, translateKeys: true, translateValues: false,
      // Names AND codes: if the dictionary lacks OffsetTimeOriginal, the code still gets picked.
      pick: ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal", "OffsetTime", "Make", "Model", 0x9011, 0x9010],
    })) ?? {};
  } catch { /* nothing in it we can read; fine */ }
  let gps = null;
  try { gps = (await exifr.gps(block)) ?? null; } catch { /* no GPS */ }
  return {
    dateTimeOriginal: tags.DateTimeOriginal ?? tags.CreateDate ?? null,
    // 0x9011 / 0x9010 in case the dictionary lacks the name.
    offsetTimeOriginal: tags.OffsetTimeOriginal ?? tags[36881] ?? tags.OffsetTime ?? tags[36880] ?? null,
    lat: Number.isFinite(gps?.latitude) ? gps.latitude : null,
    lng: Number.isFinite(gps?.longitude) ? gps.longitude : null,
    // A name, and nothing else keeps a file from making it a megabyte.
    camera: [tags.Make, tags.Model].filter(Boolean).join(" ").trim().slice(0, 100) || null,
  };
}

const [file, to, sizes] = process.argv.slice(2);
const open = () => sharp(file, { failOn: "none" });
const within = (edge) => ({ width: edge, height: edge, fit: "inside", withoutEnlargement: true });
const say = (what) => console.log(JSON.stringify(what));
try {
  const all = JSON.parse(sizes);
  const { exif } = await open().metadata();
  // Taken apart once, and the smaller ones are made from the largest: a big photo
  // is all in the opening.
  //
  // rotate() applies the EXIF orientation and drops the tag; the WebP encoder
  // writes no EXIF at all unless asked, so what is shown carries no GPS, no camera
  // serial, nothing -- the public copies are clean by construction.
  const { data, info: { width: w, height: h, channels } } = await open().rotate().resize(within(all[0][0])).raw().toBuffer({ resolveWithObject: true });
  for (const [edge, quality] of all) await sharp(data, { raw: { width: w, height: h, channels } }).resize(within(edge)).webp({ quality }).toFile(`${to}-${edge}.webp`);
  say({ w, h, ...(await readExif(exif)) });
} catch (e) { say({ error: /memory|allocat|exceeds pixel limit/i.test(e.message) ? "this is too large to open here" : e.message }); }
