// @vitest-environment node
import { expect, it } from "vitest";
import { run } from "../server/apart.js";

// What a file can ask of whoever opens it: so many times a hundred megabytes.
const asksFor = (n) => run(process.execPath, ["--jitless", "-e", `const all = []; for (let i = 0; i < ${n}; i++) all.push(Buffer.allocUnsafeSlow(100e6)); console.log("opened");`]);

it("gets as much memory as an ordinary file takes, and no more", async () => {
  expect(await asksFor(3)).toBe("opened\n");
  await expect(asksFor(9)).rejects.toThrow("this is too large to open here");
});

it("is stopped when it takes too long, or does not stop talking", async () => {
  const since = Date.now();
  await expect(run("sleep", ["30"], { timeout: 200 })).rejects.toThrow("this takes too long to open here");
  await expect(run("yes", [])).rejects.toThrow("yes had too much to say");
  expect(Date.now() - since).toBeLessThan(10_000);
});

it("says what went wrong, and what is not there at all", async () => {
  await expect(run("sh", ["-c", "echo a line >&2; echo moov atom not found >&2; exit 3"])).rejects.toThrow("sh exited 3: a line | moov atom not found");
  await expect(run("no-such-program", [])).rejects.toThrow(/no-such-program exited 127/);
});
