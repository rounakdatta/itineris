// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { noRoom, receive } from "../server/receive.js";
import { idOf } from "../server/ingest.js";

// A disk that takes the name of a file and then nothing of what is in it.
const disk = vi.hoisted(() => ({ fails: null }));
vi.mock("node:fs", async (real) => {
  const fs = await real();
  const no = () => new Writable({ write(_chunk, _encoding, done) { done(Object.assign(new Error(`${disk.fails}: write`), { code: disk.fails, syscall: "write" })); } });
  return { ...fs, createWriteStream: (...a) => (disk.fails ? no() : fs.createWriteStream(...a)) };
});

let dir;
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "itineris-receive-")); });
afterEach(() => rm(dir, { recursive: true, force: true }));

const MAX = 1024 * 1024;
const form = (files, fields = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  for (const [name, bytes, type = "image/jpeg"] of files) f.append("files", new Blob([bytes], { type }), name);
  return new Request("http://here/upload", { method: "POST", body: f });
};
const bytes = (n, fill = 7) => Buffer.alloc(n, fill);
// The same request, with what is said about its length and where it stops changed.
const again = async (request, { upTo = 1, length, fail = false } = {}) => {
  const all = Buffer.from(await request.arrayBuffer()), some = all.subarray(0, Math.floor(all.length * upTo));
  const body = new ReadableStream({ start(c) { for (let i = 0; i < some.length; i += 65536) c.enqueue(some.subarray(i, i + 65536)); if (fail) c.error(new Error("gone")); else c.close(); } });
  return new Request("http://here/upload", { method: "POST", body, duplex: "half", headers: { "content-type": request.headers.get("content-type"), ...(length ? { "content-length": String(length) } : {}) } });
};

it("every file is on the disk, whole, named and called by what is in it", async () => {
  const [a, b] = [bytes(300_000), bytes(10, 3)];
  const got = await receive(form([["Café à Paris.jpg", a], ["../../b.mov", b, "video/quicktime"]], { meta: '{"place":"Zürich"}', uploadId: "u1" }), dir, { max: MAX });
  expect(got.fields).toEqual({ meta: '{"place":"Zürich"}', uploadId: "u1" });
  expect(got.files.map(({ name, type, id }) => ({ name, type, id }))).toEqual([
    { name: "Café à Paris.jpg", type: "image/jpeg", id: idOf(a) }, { name: "b.mov", type: "video/quicktime", id: idOf(b) },
  ]);
  expect((await readFile(got.files[0].path)).equals(a)).toBe(true);
  expect(got.files.every((f) => f.path.startsWith(dir))).toBe(true);
  await got.done();
  expect(await readdir(dir)).toEqual([]);
});

it("too much is refused, whether it says so or not, and nothing of it stays", async () => {
  const big = () => form([["a.jpg", bytes(MAX + 1)]]);
  await expect(receive(await again(big(), { length: MAX * 2 }), dir, { max: MAX })).rejects.toMatchObject({ status: 413, message: "That is more than 1 MB in one go." });
  await expect(receive(await again(big()), dir, { max: MAX })).rejects.toMatchObject({ status: 413 });
  // Nor in pieces that are each small enough.
  await expect(receive(await again(form([["a.jpg", bytes(MAX * 0.6)], ["b.jpg", bytes(MAX * 0.6)]])), dir, { max: MAX })).rejects.toMatchObject({ status: 413 });
  expect(await readdir(dir)).toEqual([]);
});

it("one that is cut off halfway is not a photo, and leaves nothing either", async () => {
  for (const fail of [false, true]) {
    await expect(receive(await again(form([["a.jpg", bytes(500_000)]]), { upTo: 0.5, fail }), dir, { max: MAX }), String(fail)).rejects.toMatchObject({ status: 400 });
    expect(await readdir(dir)).toEqual([]);
  }
});

it("anything that is not a form has no files in it", async () => {
  await expect(receive(new Request("http://here/upload", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), dir, { max: MAX })).rejects.toMatchObject({ status: 400 });
  expect((await receive(form([], { meta: "{}" }), dir, { max: MAX })).files).toEqual([]);
});

it("whether there is room is asked again on the way, and when it runs out nothing stays", async () => {
  let asked = 0;
  const room = async () => { if (++asked > 2) throw noRoom(); };
  await expect(receive(await again(form([["a.mov", bytes(30e6)]])), dir, { max: 40e6, room })).rejects.toMatchObject({ status: 507 });
  expect(asked).toBe(3);
  // Or the disk is the one to say so.
  const fullDisk = () => { throw Object.assign(new Error("write"), { code: "ENOSPC" }); };
  await expect(receive(form([["a.jpg", bytes(10)]]), dir, { max: MAX, room: fullDisk })).rejects.toMatchObject({ status: 507 });
  expect(await readdir(dir)).toEqual([]);
});

it("the words that come with a photo are not a way to fill the memory", async () => {
  const got = await receive(form([], Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`word${i}`, "x".repeat(300_000)]))), dir, { max: 20e6 });
  expect(Object.values(got.fields).join("").length).toBeLessThan(1.5e6);
});

// It was one part of the form that failed, and everything behind it waited for that
// part for ever: whoever sent it never heard, and could soon send nothing more.
it("a disk that fails halfway is answered, and is not the fault of who sent it", async () => {
  for (const [code, said] of [["ENOSPC", { status: 507 }], ["EIO", { code: "EIO" }]]) {
    disk.fails = code;
    await expect(receive(form([["a.jpg", bytes(900_000)], ["b.jpg", bytes(10)]]), dir, { max: MAX }), code).rejects.toMatchObject(said);
    disk.fails = null;
    expect(await readdir(dir)).toEqual([]);
  }
});
