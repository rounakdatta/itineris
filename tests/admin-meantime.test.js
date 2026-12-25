// What somebody does while something else is on its way. Every one of these used
// to lose words, or give them to the wrong photo, or leave a photo out.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, waitFor, fireEvent, configure } from "@testing-library/svelte";

vi.mock("../admin/lib/api.js", async (orig) => (await import("./creator-server.js")).fakeApi(await orig()));
vi.mock("../admin/lib/exif.js", async (orig) => (await import("./creator-server.js")).fakeExif(await orig()));
vi.mock("../admin/lib/thumbs.js", () => ({ makeThumb: vi.fn(async () => null) }));
import { api } from "../admin/lib/api.js";
import { gallery, gate, library, no, photo, reset, server } from "./creator-server.js";
import App from "../admin/App.svelte";

configure({ asyncUtilTimeout: 6000 });
beforeEach(() => {
  vi.clearAllMocks(); reset(); localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
  history.replaceState(null, "", "/creator/");
});
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (...names) => {
  const input = screen.getByTestId("file-input");
  Object.defineProperty(input, "files", { configurable: true, value: names.map((n) => new File(["x"], n, { type: "image/jpeg" })) });
  return fireEvent.change(input);
};
const caption = () => screen.getByLabelText("Caption");
const write = (text) => fireEvent.input(caption(), { target: { value: text } });
const sheet = () => screen.queryByRole("dialog", { name: "Edit photo" });
const cell = (place) => screen.getByLabelText(new RegExp(`^\\d\\d:\\d\\d ${place}$`));
// The one line the page speaks in, and the word beside it to press.
const line = () => document.querySelector("header .state")?.textContent ?? "";
const answer = (name) => { const b = document.querySelector("header .state button"); expect(b).toHaveTextContent(name); return fireEvent.click(b); };
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const reread = async () => { const n = api.libraryWithMeta.mock.calls.length; await waitFor(() => expect(api.libraryWithMeta.mock.calls.length).toBeGreaterThan(n)); await settle(); };
const on = (id) => server.moments.find((m) => m.id === id);
const holds = (id) => server.galleries.find((g) => g.id === id).momentIds;
// Three photos on the wall, the last two in a gallery, and another gallery.
const world = () => {
  server.moments = ["Ann", "Bea", "Cat"].map((place, i) => photo(place.toLowerCase(), { place, t: `2026-03-14T1${i}:00:00+08:00`, lat: 1, lng: 2 }));
  server.galleries = [gallery("g1", "Singapore", ["bea", "cat"], { home: true }), gallery("g2", "Friends")];
};
const opened = async (place) => { await fireEvent.click(cell(place)); expect(sheet()).toBeInTheDocument(); };
const start = async () => { const app = render(App); await screen.findByRole("button", { name: "Select" }); return app; };

describe("a gallery made of all of them, while they are still coming in", { timeout: 20_000 }, () => {
  beforeEach(async () => { render(App); await screen.findByText("Start with a few photos"); });
  it("gets the ones still being read off the device", async () => {
    server.hold["read c.jpg"] = gate();
    await choose("a.jpg", "b.jpg", "c.jpg");
    await waitFor(() => expect(server.moments).toHaveLength(2));
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("14 March"));
    await press("Create");
    await screen.findByRole("heading", { name: /is ready to send/ });
    server.hold["read c.jpg"].open();
    await waitFor(() => expect(holds("g1")).toEqual(["up-a.jpg", "up-b.jpg", "up-c.jpg"]));
  });
  it("gets the one that lands while it is being made", async () => {
    server.hold["b.jpg"] = gate(); server.hold.createGallery = gate();
    await choose("a.jpg", "b.jpg");
    await waitFor(() => expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Uploading 2 of 2"));
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Rome" } });
    await press("Create"); await settle();
    server.hold["b.jpg"].open();
    await waitFor(() => expect(server.moments).toHaveLength(2)); await settle();
    server.hold.createGallery.open();
    await screen.findByRole("heading", { name: "“Rome” is ready to send" });
    await waitFor(() => expect(holds("g1")).toEqual(["up-a.jpg", "up-b.jpg"]));
  });
  it("and so does one there already is", async () => {
    cleanup(); server.galleries = [gallery("g1", "Singapore")]; render(App);
    await screen.findByText("Start with a few photos");
    server.hold["b.jpg"] = gate(); server.hold.patchGallery = gate();
    await choose("a.jpg", "b.jpg");
    await waitFor(() => expect(server.moments).toHaveLength(1));
    await fireEvent.click(await screen.findByRole("button", { name: "Singapore" })); await settle();
    server.hold["b.jpg"].open();
    await waitFor(() => expect(server.moments).toHaveLength(2)); await settle();
    server.hold.patchGallery.open(); delete server.hold.patchGallery;
    await screen.findByRole("heading", { name: "Added to “Singapore”" });
    await waitFor(() => expect(holds("g1")).toEqual(["up-a.jpg", "up-b.jpg"]));
  });
});

describe("a slow line", { timeout: 20_000 }, () => {
  beforeEach(world);
  it.each([["Save", "Save"], ["Next", "Next photo"]])("%s does not wait for it, and is about the photo it was pressed on", async (_, button) => {
    // The answer came when another photo was open. That one was put into this
    // one's gallery, and taken out of its own.
    await start(); await opened("Ann");
    await fireEvent.click(screen.getByLabelText("Friends")); await write("One");
    server.hold.patch = gate();
    await press(button);
    if (button === "Save") expect(sheet()).toBeNull();
    else { expect(screen.getByLabelText("Place")).toHaveValue("Bea"); await press("Close"); }
    await opened("Cat"); await write("Half a sentence about");
    server.hold.patch.open(); delete server.hold.patch;
    await waitFor(() => expect(holds("g2")).toEqual(["ann"])); await settle();
    expect(holds("g1")).toEqual(["bea", "cat"]); expect(on("ann").caption).toBe("One");
    // ...and it took the sheet away, with whatever was being written.
    expect(caption()).toHaveValue("Half a sentence about"); expect(screen.getByLabelText("Place")).toHaveValue("Cat");
  });
  it("what was said shows at once, and does not flicker back when an older read comes in", async () => {
    await start();
    server.hold.library = gate(); window.dispatchEvent(new Event("online")); // nothing to re-read: nothing is asked
    expect(api.libraryWithMeta).toHaveBeenCalledTimes(1);
    await opened("Ann"); await fireEvent.input(screen.getByLabelText("Place"), { target: { value: "Zoe" } }); await press("Save");
    expect(cell("Zoe")).toBeInTheDocument();
    await waitFor(() => expect(on("ann").place).toBe("Zoe"));
    await waitFor(() => expect(api.libraryWithMeta).toHaveBeenCalledTimes(2));        // asked for now, answered late
    await opened("Bea"); await fireEvent.input(screen.getByLabelText("Place"), { target: { value: "Yan" } }); await press("Save");
    await waitFor(() => expect(on("bea").place).toBe("Yan")); await settle();
    const late = server.hold.library; delete server.hold.library; late.open(); await settle();
    expect(cell("Zoe")).toBeInTheDocument(); expect(cell("Yan")).toBeInTheDocument();
  });
  it("a photo deleted does not come back with an older read", async () => {
    await start(); await opened("Ann");
    server.hold.library = gate(); await write("One"); await press("Save");
    await waitFor(() => expect(api.libraryWithMeta).toHaveBeenCalledTimes(2));
    await opened("Bea"); await press("Delete photo"); await press("Delete");
    await waitFor(() => expect(sheet()).toBeNull());
    const late = server.hold.library; delete server.hold.library; late.open(); await settle();
    expect(screen.queryByLabelText(/ Bea$/)).toBeNull(); expect(cell("Cat")).toBeInTheDocument();
  });
});

describe("no line at all", { timeout: 20_000 }, () => {
  beforeEach(world);
  it("what was changed is kept, the page says so, and it is saved when the server is back", async () => {
    await start(); await opened("Ann");
    server.fail.patch = no();
    await write("Kaya toast"); await press("Save");
    expect(sheet()).toBeNull();
    await waitFor(() => expect(line()).toMatch(/^The server is not answering\. What you changed is kept on this device\./));
    await opened("Ann"); expect(caption()).toHaveValue("Kaya toast"); await press("Close");
    server.fail = {}; await answer("Try again");
    await waitFor(() => expect(on("ann").caption).toBe("Kaya toast")); await settle();
    expect(line()).toBe("");
  });
  it("...and the one press hurries along the photos that are stuck as well", async () => {
    await start(); server.fail.patch = no(); server.fail["a.jpg"] = no();
    await choose("a.jpg"); await waitFor(() => expect(api.uploadOne).toHaveBeenCalled());
    await opened("Ann"); await write("Kaya toast"); await press("Save");
    await waitFor(() => expect(line()).toMatch(/^The server is not answering\./));
    server.fail = {}; await answer("Try again");
    // Sooner than it would have tried again by itself, which is 1.7 s at the least.
    await waitFor(() => { expect(on("ann").caption).toBe("Kaya toast"); expect(on("up-a.jpg")).toBeTruthy(); }, { timeout: 1000 });
  });
  it("...and it is not the last word on what was done to several of them since", async () => {
    await start(); server.fail.patch = no();
    await opened("Ann"); await fireEvent.input(screen.getByLabelText("Add a tag"), { target: { value: "food" } }); await press("Save");
    await waitFor(() => expect(line()).toMatch(/^The server is not answering\./));
    await press("Select"); await fireEvent.click(cell("Ann")); await fireEvent.click(cell("Bea"));
    await press("Tag"); await fireEvent.input(screen.getByLabelText("Tag to add"), { target: { value: "night" } }); await press("Add tag");
    const bar = screen.getByRole("region", { name: "Chosen photos" });
    await waitFor(() => expect(bar).toHaveTextContent("The server is not answering.")); expect(api.bulk).not.toHaveBeenCalled();
    server.fail = {}; await press("Add tag");      // back, and the queue has not noticed yet
    await waitFor(() => expect(on("bea").tags).toEqual(["night"])); await settle();
    expect(on("ann").tags).toEqual(["food", "night"]);
  });
  it("...even if the page is closed in between", async () => {
    await start(); await opened("Ann");
    server.fail.patch = no();
    await write("Kaya toast"); await press("Save"); await settle();
    cleanup(); server.fail = {};
    await start();
    await waitFor(() => expect(on("ann").caption).toBe("Kaya toast"));
  });
  it("...and opened again, the photo is there from the first with the words on it", async () => {
    // Heard before the library had come, the answer had no photo to go to, and
    // the read behind it was taken for an older one: the photo was gone.
    localStorage.setItem("itineris-said/t@example.com", JSON.stringify({ ann: { place: "Ann's" } }));
    server.hold.library = gate(); render(App); await settle(60);
    const late = server.hold.library; delete server.hold.library; late.open();
    await screen.findByRole("button", { name: "Select" });
    expect(cell("Ann's")).toBeInTheDocument();
    await waitFor(() => expect(on("ann").place).toBe("Ann's")); await reread();
    expect(cell("Ann's")).toBeInTheDocument();
  });
  it("the copy on the device never replaces what is on the page", async () => {
    await start();
    server.cached = library();                 // what the worker hands over when a read finds no network
    await opened("Ann"); await write("The words"); await press("Next photo");
    await waitFor(() => expect(on("ann").caption).toBe("The words")); await reread();
    expect(line()).toMatch(/^Saved copy/);
    await press("Previous photo"); expect(caption()).toHaveValue("The words");
    server.cached = null; await press("Next photo"); await settle();
    expect(on("ann").caption).toBe("The words");
  });
  it("no room to keep it: it does not say that it is kept", async () => {
    await start(); await opened("Ann"); server.fail.patch = no();
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    try {
      await write("Kaya toast"); await press("Save");
      await waitFor(() => expect(line()).toMatch(/^The server is not answering\. What you changed is on this page only, so keep it open\./));
    } finally { full.mockRestore(); }
  });
  it("signed out, it says so and offers the way back in", async () => {
    await start(); await opened("Ann");
    server.fail.patch = no("Signed out.", 401);
    await write("Kaya toast"); await press("Save");
    await waitFor(() => expect(line()).toMatch(/^Signed out\. What you changed is kept on this device\./));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });
  it("refused, it says why, and lets go of it when told to", async () => {
    await start(); await opened("Ann");
    server.fail.patch = no("the caption is too rude", 400);
    await write("Kaya toast"); await press("Save");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("What you changed could not be saved: the caption is too rude"));
    await answer("Discard it");
    expect(line()).toBe(""); await opened("Ann"); expect(caption()).toHaveValue("");
  });
  it("trouble stays until somebody has seen it", async () => {
    // Every read of the library used to wipe it, and one follows every upload.
    await start();
    const real = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, ...r) { if (v?.name === "big.jpg") throw new DOMException("full", "QuotaExceededError"); return real.call(this, v, ...r); };
    try {
      await choose("a.jpg", "big.jpg");
      await waitFor(() => expect(line()).toMatch(/could not be kept on this device/)); await reread();
      expect(screen.getByRole("alert")).toHaveTextContent("One of those could not be kept on this device.");
      await answer("Dismiss"); expect(screen.queryByRole("alert")).toBeNull();
    } finally { IDBObjectStore.prototype.put = real; }
  });
});

describe("a photo that lands while somebody is busy with it", { timeout: 20_000 }, () => {
  beforeEach(world);
  const queued = async (...names) => { server.hold[names.at(-1)] = gate(); await choose(...names); await fireEvent.click(await screen.findByRole("button", { name: `Edit queued photo ${names.at(-1)}` })); };
  const land = (name) => server.hold[name].open();
  it("keeps its sheet, and the words in it", async () => {
    await start(); await queued("a.jpg");
    const was = sheet(); await write("Half a sentence about");
    land("a.jpg"); await reread();
    expect(sheet()).toBe(was); expect(caption()).toHaveValue("Half a sentence about");
    await press("Save"); await waitFor(() => expect(on("up-a.jpg").caption).toBe("Half a sentence about"));
  });
  it("...with no network for the read that follows, or a read from before it landed", async () => {
    await start(); server.cached = library();
    await queued("a.jpg"); await write("Half a sentence about");
    land("a.jpg"); await reread();
    expect(caption()).toHaveValue("Half a sentence about"); expect(cell("a.jpg")).toBeInTheDocument();
    server.cached = null; server.hold.library = gate(); await press("Save"); await reread();
    server.hold["b.jpg"] = gate(); await choose("b.jpg"); await screen.findByRole("button", { name: "Edit queued photo b.jpg" });
    land("b.jpg"); await fireEvent.click(await screen.findByRole("button", { name: "Edit b.jpg" })); await write("And the other half");
    const late = server.hold.library; delete server.hold.library; late.open(); await settle();
    expect(caption()).toHaveValue("And the other half"); expect(cell("b.jpg")).toBeInTheDocument();
  });
  it("taken out of its gallery on the way up, it is not published there", async () => {
    await start();
    await fireEvent.change(screen.getByLabelText("Filter photos"), { target: { value: "g1" } });
    await queued("a.jpg"); await fireEvent.click(screen.getByLabelText("Singapore")); await press("Save");
    expect(api.uploadOne.mock.calls[0][0].metaForServer.galleries).toEqual(["g1"]);     // which is how it left
    land("a.jpg"); await waitFor(() => expect(api.patchGallery).toHaveBeenCalledWith("g1", { remove: ["up-a.jpg"] }));
    expect(holds("g1")).toEqual(["bea", "cat"]);
  });
  it("what was saved on the way up is still there after opening it and going on", async () => {
    await start(); await queued("a.jpg"); server.hold["b.jpg"] = gate(); await choose("b.jpg");
    await write("Hainanese chicken rice"); await press("Save");
    land("a.jpg"); await fireEvent.click(await screen.findByRole("button", { name: "Edit a.jpg" }));
    expect(caption()).toHaveValue("Hainanese chicken rice"); await reread();
    await press("Next photo"); await settle(50);
    expect(on("up-a.jpg").caption).toBe("Hainanese chicken rice");
  });
  it("words that could not follow it are kept, not lost", async () => {
    await start(); await queued("a.jpg"); await write("Hainanese chicken rice"); await press("Save");
    server.fail.patch = no(); land("a.jpg");
    await waitFor(() => expect(line()).toMatch(/What you changed is kept on this device/)); await reread();
    server.fail = {}; await answer("Try again");
    await waitFor(() => expect(on("up-a.jpg").caption).toBe("Hainanese chicken rice"));
  });
  it("a batch is written up while it goes up, from one photo to the next", async () => {
    await start(); server.hold["b.jpg"] = gate(); server.hold["c.jpg"] = gate();
    await choose("a.jpg", "b.jpg", "c.jpg");
    await fireEvent.click(await screen.findByRole("button", { name: "Edit a.jpg" }));
    await screen.findByText("1 of 3"); await write("One");
    await press("Next photo"); await screen.findByText(/^2 of 3/); expect(caption()).toHaveValue(""); await write("Two");
    land("b.jpg"); await waitFor(() => expect(on("up-b.jpg")).toBeTruthy()); await settle();
    expect(caption()).toHaveValue("Two");
    await press("Next photo"); await screen.findByText(/^3 of 3/); await write("Three"); await press("Save"); land("c.jpg");
    await waitFor(() => expect(server.moments.slice(3).map((m) => m.caption)).toEqual(["One", "Two", "Three"]));
  });
  it("taken out of the queue when it was halfway up, it does not turn up after all", async () => {
    await start();
    await fireEvent.change(screen.getByLabelText("Filter photos"), { target: { value: "g1" } });
    await queued("a.jpg"); await press("Remove from the queue"); await press("Remove");
    await waitFor(() => expect(sheet()).toBeNull());
    land("a.jpg"); await waitFor(() => expect(api.remove).toHaveBeenCalledWith("up-a.jpg")); await settle();
    expect(holds("g1")).toEqual(["bea", "cat"]); expect(screen.queryByLabelText(/a\.jpg/)).toBeNull();
  });
  it("...nor when it had got there already, and nobody had heard", async () => {
    await start();
    await fireEvent.change(screen.getByLabelText("Filter photos"), { target: { value: "g1" } });
    server.fail["answer a.jpg"] = true; await choose("a.jpg");
    await waitFor(() => expect(holds("g1")).toContain("up-a.jpg"));
    await press("Remove a.jpg from the queue");
    await waitFor(() => expect(on("up-a.jpg")).toBeFalsy()); await reread();
    expect(holds("g1")).toEqual(["bea", "cat"]); expect(screen.queryByLabelText(/a\.jpg/)).toBeNull();
  });
  it("...while one that was here before stays", async () => {
    server.moments.push(photo("up-a.jpg", { place: "Dee", uploadId: "last year" }));
    await start(); await queued("a.jpg"); await press("Remove from the queue"); await press("Remove");
    land("a.jpg"); await reread(); await settle(50);
    expect(api.remove).not.toHaveBeenCalled(); expect(cell("Dee")).toBeInTheDocument();
  });
  it("the page closed before it was heard of: what is said on the next visit still follows it", async () => {
    await start();
    await fireEvent.change(screen.getByLabelText("Filter photos"), { target: { value: "g1" } });
    server.hold["answer a.jpg"] = gate(); await choose("a.jpg"); await waitFor(() => expect(holds("g1")).toContain("up-a.jpg"));
    cleanup(); delete server.hold["answer a.jpg"]; server.hold["a.jpg"] = gate(); await start();
    await fireEvent.click(await screen.findByRole("button", { name: "Edit queued photo a.jpg" }));
    await write("Hainanese chicken rice"); await fireEvent.click(screen.getByLabelText("Singapore")); await press("Save");
    land("a.jpg"); await waitFor(() => expect(on("up-a.jpg").caption).toBe("Hainanese chicken rice"));
    await waitFor(() => expect(holds("g1")).toEqual(["bea", "cat"]));
    expect(screen.getByLabelText("New photos")).toHaveTextContent("1 new photo");      // and not "nothing new, one was already here"
  });
  it("nothing goes up before it is known whose page this is", async () => {
    await start(); server.hold["a.jpg"] = gate(); await choose("a.jpg"); await waitFor(() => expect(api.uploadOne).toHaveBeenCalled());
    cleanup(); server.hold = {}; api.uploadOne.mockClear(); api.me.mockImplementationOnce(async () => { throw no(); });
    render(App); await screen.findByRole("button", { name: "Try again" }); await settle(50);
    expect(api.uploadOne).not.toHaveBeenCalled();
    await press("Try again"); await waitFor(() => expect(on("up-a.jpg")).toBeTruthy());
  });
  it("deleted and added again, it is one photo", async () => {
    await start(); await choose("a.jpg"); await waitFor(() => expect(on("up-a.jpg")).toBeTruthy());
    await fireEvent.click(await screen.findByRole("button", { name: "Edit a.jpg" })); await press("Delete photo"); await press("Delete");
    await waitFor(() => expect(sheet()).toBeNull());
    await choose("a.jpg"); await waitFor(() => expect(on("up-a.jpg")).toBeTruthy()); await reread();
    expect(screen.getAllByRole("button", { name: "Edit a.jpg" })).toHaveLength(1);
  });
  it("one that got there without anybody hearing is still the one that is open", async () => {
    // The upload arrives, the answer does not, and the next try is told "that
    // is here already": the sheet has to find its photo under another id.
    await start(); server.fail["answer a.jpg"] = true;
    await queued("a.jpg"); await write("Half a sentence about"); land("a.jpg");
    await waitFor(() => expect(on("up-a.jpg")).toBeTruthy()); server.fail = {};
    await waitFor(() => expect(screen.queryByText(/Waiting to upload|not up yet/)).toBeNull(), { timeout: 6000 });
    expect(caption()).toHaveValue("Half a sentence about");
    await press("Save"); await waitFor(() => expect(on("up-a.jpg").caption).toBe("Half a sentence about"));
  });
});
