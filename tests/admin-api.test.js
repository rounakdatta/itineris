import { afterEach, describe, it, expect, vi } from "vitest";
import { api, splitIso, joinIso, OFFSETS, galleryUrl, storyUrl } from "../admin/lib/api.js";

describe("who said no", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = async (body, status) => { vi.stubGlobal("fetch", async () => new Response(body, { status })); return api.patch("a", {}).then(() => "yes", (e) => [e.status, e.message]); };
  it("the server, in its own words", async () => {
    expect(await answer('{"error":"not found"}', 404)).toEqual([404, "not found"]);
    expect(await answer('{"error":"lat and lng go together"}', 400)).toEqual([400, "lat and lng go together"]);
    expect(await answer("Internal Server Error", 500)).toEqual([500, "The server is not answering."]);
    expect((await answer("", 401))[0]).toBe(401);
  });
  // While a new version starts, the proxy in front answers for it. Taken at its
  // word, "404" meant the photo was gone, and what was written on it with it.
  it("not whatever stands in front of it, or a café's sign-in page", async () => {
    for (const [body, status] of [["404 page not found\n", 404], ["<html>Forbidden</html>", 403], ["<html>Welcome to our wifi</html>", 200]]) {
      expect(await answer(body, status), body).toEqual([0, "The server is not answering."]);
    }
  });
  it("nor nobody at all, in the browser's words", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    await expect(api.patch("a", {})).rejects.toMatchObject({ status: 0, message: "The server is not answering." });
  });
});

describe("sending one up", () => {
  afterEach(() => vi.unstubAllGlobals());
  const sent = vi.fn();
  const answers = (status, responseText) => vi.stubGlobal("XMLHttpRequest", class {
    upload = {}; status = status; responseText = responseText;
    open() {} send(form) { sent(form); this.onload(); }
  });
  const item = (size = 3) => { const file = new Blob(["abc"]); Object.defineProperty(file, "size", { value: size }); return { id: "a", name: "a.mp4", type: "video/mp4", file }; };
  it("what the server says about itself is passed on, and a proxy's page is not", async () => {
    answers(507, '{"error":"There is no room left on the server."}');
    await expect(api.uploadOne(item())).rejects.toMatchObject({ status: 507, message: "There is no room left on the server." });
    answers(502, "Bad Gateway");
    await expect(api.uploadOne(item())).rejects.toMatchObject({ status: 502, message: "server error 502" });
  });
  it("one that is larger than the server takes is refused here, and never sent", async () => {
    sent.mockClear(); answers(200, '{"created":[]}');
    expect(await api.uploadOne(item(200 * 1024 * 1024 + 1))).toEqual({ error: "This is over 200 MB, and that is the most that fits." });
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("time editing helpers", () => {
  it("split keeps seconds and offset apart from what the picker edits", () => {
    expect(splitIso("2026-03-14T08:40:12+08:00")).toEqual({ local: "2026-03-14T08:40", seconds: ":12", offset: "+08:00" });
    expect(splitIso("2026-03-14T08:40-05:30")).toEqual({ local: "2026-03-14T08:40", seconds: ":00", offset: "-05:30" });
    expect(splitIso("garbage")).toEqual({ local: "", seconds: ":00", offset: "+00:00" });
  });
  it("join round-trips", () => {
    expect(joinIso(splitIso("2026-03-14T08:40:12+08:00"))).toBe("2026-03-14T08:40:12+08:00");
    expect(OFFSETS).toContain("+05:30");
  });
  it("share links", () => {
    expect(galleryUrl("abc")).toMatch(/\/g\/abc$/);
    expect(storyUrl("abc", "m1")).toMatch(/\/g\/abc#m\/m1$/);
    expect(storyUrl(null, "m1")).toMatch(/\/#m\/m1$/);
    // A gallery that has been given its own name gets the pretty URL; one
    // that has not falls back to the token, which never stops working.
    expect(galleryUrl({ id: "abc", slug: "singaporeeats" })).toMatch(/\/singaporeeats$/);
    expect(galleryUrl({ id: "abc" })).toMatch(/\/g\/abc$/);
    expect(storyUrl({ id: "abc", slug: "singaporeeats" }, "m1")).toMatch(/\/singaporeeats#m\/m1$/);
  });
});
