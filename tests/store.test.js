// @vitest-environment node
import { expect, it } from "vitest";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Store } from "../server/store.js";

it("housekeeping that began before the first sign-in does not bring the old library back", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "itineris-store-")), old = path.join(dir, "library", "moments.json"), uid = "a".repeat(16);
  try {
    await mkdir(path.dirname(old), { recursive: true });
    await writeFile(old, JSON.stringify([{ id: "m1", t: "2026-03-14T08:40:00+08:00", media: {} }]));
    const store = new Store(dir); await store.init();
    const sweeping = await store.legacy();
    await store.adopt(uid, "t@example.com");
    await sweeping.updateMoments((ms) => ms.map((m) => ({ ...m, place: "Maxwell" })));
    await expect(access(old)).rejects.toThrow();
    expect(JSON.parse(await readFile(path.join(dir, "users", uid, "moments.json"), "utf8"))).toHaveLength(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
