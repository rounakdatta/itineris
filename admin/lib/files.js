// What was dropped or picked, as photos and videos. A folder arrives from a
// drop as one file that is not a photo, so it is opened: a trip usually IS a
// folder, and doing nothing with it looks broken.
const USABLE = /\.(jpe?g|png|webp|hei[cf]|avif|mp4|m4v|mov|webm|mkv|3gp|3g2)$/i;
export const usable = (list) => [...(list ?? [])].filter((f) => /^(image|video)\//.test(f.type) || USABLE.test(f.name));

const readAll = async (dir) => {
  const reader = dir.createReader(), out = [];
  // It hands back a hundred at a time, and then none.
  for (;;) {
    const some = await new Promise((ok) => reader.readEntries(ok, () => ok([])));
    if (!some.length) return out;
    out.push(...some);
  }
};
async function walk(entry) {
  if (entry.isFile) return new Promise((ok) => entry.file((f) => ok([f]), () => ok([])));
  if (entry.isDirectory) return (await Promise.all((await readAll(entry)).map(walk))).flat();
  return [];
}
export async function filesIn(transfer) {
  // Read before the first await: the browser empties the list after the event.
  const loose = [...(transfer?.files ?? [])];
  const entries = [...(transfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return usable(loose);
  return usable((await Promise.all(entries.map(walk))).flat());
}
