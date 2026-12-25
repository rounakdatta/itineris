// One made-up day, for anybody who has not made theirs yet: real streets, a
// real walk, real photographs (see README.md for whose). It is an ordinary
// gallery in every respect, so the front page can run the product on it.
const files = import.meta.glob("./*.webp", { eager: true, query: "?url", import: "default" });
const photo = (id, name, clock, place, w, h, captions = []) => ({
  id: `rome-${id}`, t: `2026-10-17T${clock}+02:00`, ...place, captions, tags: [],
  media: { src: files[`./${name}.webp`], thumb: files[`./${name}-240.webp`], print: files[`./${name}-720.webp`], w, h },
});
const at = (place, lat, lng) => ({ place, lat, lng });

const colosseum = at("Colosseum", 41.8909, 12.49164);
const trevi = at("Trevi Fountain", 41.90077, 12.48327);
const pantheon = at("Pantheon", 41.89905, 12.47679);
const agostino = at("Via di Sant'Agostino", 41.90051, 12.47384);
const umberto = at("Ponte Umberto I", 41.90254, 12.47136);

export const moments = [
  photo(1, "colosseum", "08:40", colosseum, 1400, 933, [{ text: "Here before the queues", font: "editorial", size: "l", x: 0.5, y: 0.76 }]),
  photo(2, "colosseum-arch", "09:15", colosseum, 931, 1400, [{ text: "The cheap seats", font: "marker", size: "l", x: 0.5, y: 0.82, rot: -4 }]),
  photo(3, "trevi", "10:55", trevi, 1400, 948, [{ text: "One coin each. That means we have to come back.", font: "clean", size: "m", bg: "dark", x: 0.5, y: 0.76 }]),
  photo(4, "trevi-horse", "11:05", trevi, 1400, 1029),
  photo(5, "pantheon", "12:02", pantheon, 1400, 937, [{ text: "Noon. The sun lets itself in.", font: "elegant", size: "l", x: 0.5, y: 0.76 }]),
  photo(6, "sant-agostino", "18:35", agostino, 933, 1400, [{ text: "not on the plan", font: "tall", size: "l", x: 0.5, y: 0.8 }]),
  photo(7, "ponte-umberto", "20:10", umberto, 1400, 932, [{ text: "One last look", font: "editorial", size: "l", x: 0.5, y: 0.76 }]),
];

// How far each of them is on foot, and which way: the format server/walk.js
// publishes, keyed by server/route.js's walkKey.
export const walks = {
  "41.8909,12.49164>41.90077,12.48327": { m: 1577, p: "cyt~FwwfkABZEFAFMn@Mp@EAEA[bBELELy@hB[n@EHgA`Ce@bA]p@a@|@CDADi@dACFABABCHAB?DABEPGLw@rAOVMXe@dA{@dBaBjDAHAD?@?@ILc@|@EJCAOOMOEFKTKRA?I?K?I@I@IBKHGDGFIJEHCDCFABABCB??C@A?A?A?CAAAACEOI[A@OHk@`@a@\\_@Ru@VOBSF_@AKXcBr@E@EW{C`AAGAGAEAEAGUm@aANaAPgA\\qBr@q@TGBEEKo@Ok@K_@AEGSAG" },
  "41.90077,12.48327>41.89905,12.47679": { m: 607, p: "yvv~FmcekA@FFR@DJ^Nj@Jn@DDHZR`B`@|CDXHC@L@J?FFf@@L@t@FjA?FCd@@pAPh@Pb@JNHEF^LZDH@FLhARjCHZ^T?V@ZPA" },
  "41.89905,12.47679>41.90051,12.47384": { m: 392, p: "alv~F}zckAQ@@Z}@FO@?NE@_@De@DM@A?Bx@A??v@?P@@?JAXANG\\EZEZARAL?N@A?VDrC?@A?A?I@A?Q@A?s@DCB@F??" },
  "41.90051,12.47384>41.90254,12.47136": { m: 375, p: "euv~FohckA??AGAL?jA?LBNAT@LBt@GVSLe@VBJDN?@ULC@MFA@AAsAp@qAp@?BC@A@C@[R?@A@KFOHEB???CCKaAd@" },
};
