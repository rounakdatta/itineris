// A creator's server that behaves: what goes up, is named or is placed is there
// on the next read, as it is on the real one. Anything can be held on its way
// or refused, because the bugs are in what somebody does in the meantime.
//
//   server.hold["a.jpg"] = gate()        that upload; also "read a.jpg" (off the
//   server.hold.patch = gate()           device), "answer a.jpg" (it got there),
//   server.fail.patch = no(...)          library, patch, patchGallery,
//                                        createGallery. The same names fail.
import { vi } from "vitest";

export const gate = () => { let open; const until = new Promise((ok) => { open = ok; }); return { until, open }; };
export const no = (message = "The server is not answering.", status = 0) => Object.assign(new Error(message), { status });
const blank = () => ({ moments: [], galleries: [], tracks: [], hold: {}, fail: {}, cached: null });
export const server = blank();
export const reset = () => Object.assign(server, blank());

const held = async (what) => { await server.hold[what]?.until; };
const may = (what) => { if (server.fail[what]) throw server.fail[what]; };
const plain = (x) => JSON.parse(JSON.stringify(x));
const inside = (id) => server.galleries.filter((g) => g.momentIds.includes(id)).map((g) => g.id);
const find = (id) => { const m = server.moments.find((x) => x.id === id); if (!m) throw no("not found", 404); return m; };
const into = (id, { add = [], remove = [], ...rest }) => {
  const g = server.galleries.find((x) => x.id === id); if (!g) throw no("not found", 404);
  Object.assign(g, rest); g.momentIds = [...new Set([...g.momentIds, ...add])].filter((x) => !remove.includes(x));
  return plain(g);
};
export const library = () => plain({ tracks: server.tracks, moments: server.moments.map((m) => ({ ...m, galleries: inside(m.id) })), galleries: server.galleries.map((g) => ({ ...g, count: g.momentIds.length })) });

export const fakeApi = (m) => ({ ...m, api: { ...m.api,
  me: vi.fn(async () => ({ signedIn: true, google: true, email: "t@example.com", name: "T Example", owner: true })),
  resolveLink: vi.fn(async () => ({ name: "Zahrat Lebnan", lat: 24.471235, lng: 54.371235, cid: "5", mapsUrl: "https://maps.google.com/?cid=5" })),
  // `cached`: what the service worker hands over when there is no network.
  libraryWithMeta: vi.fn(async () => {
    may("library");
    if (server.cached) return { fromCache: true, body: plain(server.cached) };
    const body = library(); await held("library"); return { fromCache: false, body };
  }),
  uploadOne: vi.fn(async (item) => {
    const { galleries = [], ...said } = plain(item.metaForServer);
    await held(item.name); may(item.name);
    const id = `up-${item.name}`, here = server.moments.find((x) => x.id === id);
    const made = { t: `2026-03-14T1${server.moments.length}:00:00+08:00`, lat: null, lng: null, place: "", caption: "", tags: [], media: { src: `media/${item.name}`, w: 3, h: 4 }, filename: item.name, uploadId: item.id, ...said, id };
    if (!here) server.moments.push(made);
    for (const g of galleries) into(g, { add: [id] });
    await held(`answer ${item.name}`); if (server.fail[`answer ${item.name}`]) throw no();          // it got there, and nobody heard
    return here ? { created: [], duplicates: [{ ...plain(here), filename: item.name }], errors: [] } : { created: [plain(made)], duplicates: [], errors: [] };
  }),
  createGallery: vi.fn(async ({ momentIds = [], ...b }) => {
    may("createGallery");
    const g = { trackCount: 0, trackIds: [], ...b, id: `g${server.galleries.length + 1}`, momentIds };
    server.galleries.push(g); const answer = plain(g);
    await held("createGallery"); return answer;
  }),
  patchGallery: vi.fn(async (id, body) => { may("patchGallery"); const g = into(id, body); await held("patchGallery"); return g; }),
  bulk: vi.fn(async (ids, { addTags = [], removeTags = [], ...body }) => {
    may("bulk");
    for (const x of server.moments) if (ids.includes(x.id)) Object.assign(x, body, { tags: [...new Set([...x.tags, ...addTags])].filter((t) => !removeTags.includes(t)) });
    return { updated: ids.length };
  }),
  patch: vi.fn(async (id, body) => {
    const said = plain(body); await held("patch"); may("patch");
    const x = find(id); if ("place" in said || "lat" in said) delete x.google;
    Object.assign(x, said, said.captions ? { caption: said.captions[0]?.text ?? "" } : {});
    return plain({ ...x, galleries: inside(id) });
  }),
  remove: vi.fn(async (id) => { find(id); server.moments = server.moments.filter((x) => x.id !== id); for (const g of server.galleries) g.momentIds = g.momentIds.filter((x) => x !== id); return { deleted: id }; }),
} });
export const fakeExif = (m) => ({ ...m, readExif: vi.fn(async (f) => { await held(`read ${f.name}`); return {}; }) });

export const photo = (id, o = {}) => ({ id, t: "2026-03-14T08:40:00+08:00", lat: null, lng: null, place: "", caption: "", tags: [], media: { src: `media/${id}.webp`, thumb: `media/${id}-t.webp`, w: 3, h: 4 }, ...o });
export const gallery = (id, title, momentIds = [], o = {}) => ({ id, title, home: false, trackCount: 0, trackIds: [], momentIds, ...o });
