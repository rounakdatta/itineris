// What somebody uploads, on the disk as it arrives and named on the way.
//
// It used to be read into memory first, three times over by the time a photo or
// a video was made of it: one long video took more than half of what this
// process may use, and two at once took it down for everybody.
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import Busboy from "@fastify/busboy";
import { idFrom } from "./ingest.js";

const no = (message, status) => Object.assign(new Error(message), { status });
export const noRoom = () => no("There is no room left on the server, so nothing was saved.", 507);

// -> { fields, files: [{ path, name, type, id }], done }. The files are in a
// folder of their own under `dir`; `done()` takes away whatever nobody moved.
// `room()` throws when there is none left on the disk.
export async function receive(request, dir, { max, room = () => {} }) {
  const tooBig = () => no(`That is more than ${Math.round(max / 1024 / 1024)} MB in one go.`, 413);
  if (+(request.headers.get("content-length") ?? 0) > max) throw tooBig();
  let form;
  try { form = new Busboy({ headers: { "content-type": request.headers.get("content-type") ?? "" }, limits: { files: 50, fields: 10, fieldSize: 128 * 1024 } }); }
  catch { throw no("no files", 400); }

  await mkdir(dir, { recursive: true });
  const here = await mkdtemp(path.join(dir, "upload-"));
  const done = () => rm(here, { recursive: true, force: true }).catch(() => {});
  const fields = {}, files = [], streams = [], saved = [];
  form.on("field", (name, value) => { fields[name] = value; });
  form.on("file", (_field, stream, name, _encoding, type) => {
    const file = { path: path.join(here, String(files.length)), name: name ?? "", type, id: null }, hash = createHash("sha256");
    const save = pipeline(stream, async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } }, createWriteStream(file.path)).then(() => { file.id = idFrom(hash); });
    // Told below, once, whatever went wrong first. A disk that will not take it
    // ends the rest as well: nobody reads on, and the form would wait for ever
    // for the room to go on.
    save.catch((e) => form.destroy(e)); stream.on("error", () => {});
    files.push(file); streams.push(stream); saved.push(save);
  });
  try {
    let n = 0, ask = 0;
    await pipeline(request.body ?? [], async function* (chunks) {
      for await (const c of chunks) {
        if ((n += c.length) > max) throw tooBig();
        // And again every few megabytes: many can be on their way at once, and
        // each of them fitted when it set out.
        if (n > ask) { ask = n + 8e6; await room(); }
        yield c;
      }
    }, form);
    await Promise.all(saved);
  } catch (e) {
    // Cut off halfway. The part that was arriving will never end by itself.
    for (const s of streams) s.destroy(e);
    await Promise.allSettled(saved);
    await done();
    if (e.code === "ENOSPC") throw noRoom();
    // Ours to answer for, and worth another try later.
    if (e.status || ["open", "write"].includes(e.syscall)) throw e;
    throw no("The upload did not arrive whole.", 400);
  }
  return { fields, files, done };
}
