import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/svelte";
import { SvelteSet } from "svelte/reactivity";

vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  return { ...m, api: { ...m.api, bulk: vi.fn(async () => ({ updated: 2 })), patchGallery: vi.fn(async () => ({})), createGallery: vi.fn(async (b) => ({ id: "newgallery12", ...b })), remove: vi.fn(async () => ({})) } };
});
import { api } from "../admin/lib/api.js";
import BulkBar from "../admin/BulkBar.svelte";
import MomentList from "../admin/MomentList.svelte";

const galleries = [{ id: "g1", title: "Home", home: true }, { id: "g2", title: "Friends" }];
const flush = () => new Promise((r) => setTimeout(r, 0));
const press = (name, from = screen) => fireEvent.click(from.getByRole("button", { name }));
// Two photos, both with whatever is passed on top.
const two = (both = {}) => ["a", "b"].map((id, i) => ({ id, t: `2026-03-1${4 + i}T08:40:00+08:00`, lat: null, lng: null, place: "", tags: [], galleries: [], media: { src: `media/${id}.webp` }, ...both }));
beforeEach(() => vi.clearAllMocks());

describe("BulkBar: tags", () => {
  it("a tag is a switch: one press puts it on them all, the next takes it off", async () => {
    const onChange = vi.fn();
    const { rerender } = render(BulkBar, { chosen: two(), galleries, suggestions: ["food"], onChange });
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await press("Tag");
    const food = screen.getByRole("button", { name: "food" });
    expect(food).toHaveAttribute("aria-pressed", "false");
    await fireEvent.click(food); await flush();
    expect(api.bulk).toHaveBeenLastCalledWith(["a", "b"], { addTags: ["food"] });
    expect(onChange).toHaveBeenCalled();
    await rerender({ chosen: two({ tags: ["food"] }) });
    expect(food).toHaveAttribute("aria-pressed", "true");
    await fireEvent.click(food); await flush();
    expect(api.bulk).toHaveBeenLastCalledWith(["a", "b"], { removeTags: ["food"] });
  });
  it("says yes only when every one of them has it, so a press can never quietly undo half", async () => {
    const [a, b] = two();
    render(BulkBar, { chosen: [{ ...a, tags: ["food"] }, b], galleries, suggestions: [] });
    await press("Tag");
    expect(screen.getByRole("button", { name: "food" })).toHaveAttribute("aria-pressed", "false");
    await press("food"); await flush();
    expect(api.bulk).toHaveBeenLastCalledWith(["a", "b"], { addTags: ["food"] });
  });
  it("a tag nobody has used yet is typed", async () => {
    render(BulkBar, { chosen: two(), galleries });
    await press("Tag");
    expect(screen.getByRole("button", { name: "Add tag" })).toBeDisabled();
    await fireEvent.input(screen.getByLabelText("Tag to add"), { target: { value: " Night Market " } });
    await press("Add tag"); await flush();
    expect(api.bulk).toHaveBeenCalledWith(["a", "b"], { addTags: ["night market"] });
    expect(screen.getByLabelText("Tag to add")).toHaveValue("");       // ready for the next one
  });
});

describe("BulkBar: galleries", () => {
  // It was a <select> and an Add button: two presses to put them in, no way to
  // see whether they were already, and none at all to take them out.
  it("a gallery is a switch too", async () => {
    const { rerender } = render(BulkBar, { chosen: two(), galleries });
    await press("Gallery");
    const friends = screen.getByRole("button", { name: "Friends" });
    await fireEvent.click(friends); await flush();
    expect(api.patchGallery).toHaveBeenLastCalledWith("g2", { add: ["a", "b"] });
    await rerender({ chosen: two({ galleries: ["g2"] }) });
    expect(friends).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-pressed", "false");
    await fireEvent.click(friends); await flush();
    expect(api.patchGallery).toHaveBeenLastCalledWith("g2", { remove: ["a", "b"] });
  });
  it("makes a new one out of them, right here, and ends on the link to send", async () => {
    // window.prompt would answer even if the field were never rendered, so the
    // test would pass against exactly the thing this replaced.
    vi.stubGlobal("prompt", () => { throw new Error("window.prompt is not a design"); });
    const onExit = vi.fn();
    render(BulkBar, { chosen: two(), galleries, onExit });
    await press("Gallery");
    await press("New gallery");
    // Already named after what the photos know about themselves.
    expect(screen.getByLabelText("Title")).toHaveValue("14–15 March");
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: " Trip mates " } });
    await press("Create"); await flush();
    // Created WITH the photos in it: a new gallery that comes out empty, and
    // has to be filled by a second trip through the same selection, is a
    // chore nobody should be handed.
    expect(api.createGallery).toHaveBeenCalledWith(expect.objectContaining({ title: "Trip mates", momentIds: ["a", "b"], home: false }));
    expect(api.patchGallery).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "“Trip mates” is ready to send" })).toBeInTheDocument();
    expect(screen.getByRole("code")).toHaveTextContent("localhost:3000/g/newgallery12");
    expect(onExit).not.toHaveBeenCalled();                              // the link is not snatched away
    // One way on from here. The tools stayed underneath, with a Done of their
    // own, and which of the two finished what was anybody's guess.
    expect(screen.queryByText("2 selected")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Done/ })).toHaveLength(1);
    await press("Done");
    expect(onExit).toHaveBeenCalledTimes(1);
  });
  it("with no gallery yet, Gallery goes straight to naming the first", async () => {
    render(BulkBar, { chosen: two(), galleries: [] });
    await press("Gallery");
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();   // there is no list to go back to
  });
});

describe("BulkBar: one place for all of them", () => {
  const known = [{ key: "g:ChIJyamo", name: "Yamo", lat: 37.7619, lng: -122.4194, placeId: "ChIJyamo", mapsUrl: "https://maps.google.com/?cid=77", google: { placeId: "ChIJyamo" }, count: 3 }];
  it("the button names what is missing, then what it will do", async () => {
    render(BulkBar, { chosen: two(), galleries, known });
    await press("Place");
    expect(screen.getByRole("heading", { name: "Put both at one place" })).toBeInTheDocument();
    // Raw latitude and longitude fields used to be the only way here.
    expect(screen.queryByLabelText("Latitude")).toBeNull();
    expect(screen.getByRole("button", { name: "Pick a spot first" })).toBeDisabled();
    await press("Yamo");
    expect(screen.getByLabelText("Place name")).toHaveValue("Yamo");
    await press("Put both here"); await flush();
    expect(api.bulk).toHaveBeenCalledWith(["a", "b"], { lat: 37.7619, lng: -122.4194, place: "Yamo", mapsUrl: "https://maps.google.com/?cid=77", placeId: "ChIJyamo" });
  });
  it("the map opens where the photos around them were, and on the world when nobody knows", async () => {
    // Photos sent from a phone arrive without a place, a whole trip at a time.
    // Their map opened on the globe with the trip's other photos all in one city.
    const maps = (await import("maplibre-gl")).default.Map.instances;
    const { unmount } = render(BulkBar, { chosen: two(), galleries, neighbours: { prev: null, next: { id: "n", lat: 1.29, lng: 103.86 } } });
    await press("Place"); await flush();
    expect(maps.at(-1).options).toMatchObject({ center: [103.86, 1.29], zoom: 14 });
    unmount();
    render(BulkBar, { chosen: two(), galleries }); await press("Place"); await flush();
    expect(maps.at(-1).options.zoom).toBeLessThan(2);
  });
  it("a spot pressed on the map needs no name, and leaves the names they have", async () => {
    render(BulkBar, { chosen: two({ place: "Somewhere" }), galleries }); await press("Place"); await flush();
    const map = (await import("maplibre-gl")).default.Map.instances.at(-1);
    map.handlers.click[0]({ lngLat: { lat: 37.7614, lng: -122.4118 } });
    await screen.findByRole("button", { name: "Put both here" });
    await press("Put both here"); await flush();
    expect(api.bulk).toHaveBeenCalledWith(["a", "b"], { lat: 37.7614, lng: -122.4118 });
  });
});

describe("BulkBar: deleting", () => {
  it("asks first, in the bar, and says what is kept", async () => {
    vi.stubGlobal("confirm", () => { throw new Error("window.confirm is not a design"); });
    const onExit = vi.fn();
    render(BulkBar, { chosen: two().slice(0, 1), galleries, onExit });
    await press("Delete");
    expect(screen.getByRole("alert")).toHaveTextContent(/Delete 1 photo\?.*original files are kept/);
    expect(api.remove).not.toHaveBeenCalled();
    await press("Keep");
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Delete");
    await press("Delete"); await flush();
    expect(api.remove).toHaveBeenCalledWith("a");
    expect(onExit).toHaveBeenCalled();                                   // nothing is left to be selected
  });
  it("says so when it did not work, and keeps them chosen", async () => {
    api.remove.mockImplementation(async () => { throw new Error("the server is not answering"); });
    const onExit = vi.fn();
    render(BulkBar, { chosen: two(), galleries, onExit });
    await press("Delete"); await press("Delete"); await flush();
    expect(screen.getByText("the server is not answering")).toBeInTheDocument();
    expect(onExit).not.toHaveBeenCalled();
    api.remove.mockImplementation(async () => ({}));
  });
});

describe("MomentList", () => {
  const ms = [
    { id: "a", t: "2026-03-14T08:40:00+08:00", lat: 1, lng: 2, place: "Chinatown", tags: ["food"], galleries: ["g1"], media: { src: "media/a.webp", w: 3, h: 4 } },
    { id: "b", t: "2026-03-14T09:40:00+08:00", lat: null, lng: null, place: "", tags: [], galleries: [], media: { src: "media/b.webp" }, tz: "unknown" },
  ];
  const clip = { id: "c", t: "2026-03-14T10:40:00+08:00", lat: null, lng: null, tags: [], galleries: ["g1", "g2"], media: { src: "media/c.webp", type: "video" } };
  const cell = (time) => screen.getByLabelText(new RegExp(`^${time} `));

  it("marks what is exceptional about a photo, and nothing that is ordinary", () => {
    const { container, rerender } = render(MomentList, { moments: [...ms, clip] });
    expect(screen.getByTitle("Video")).toBeInTheDocument();
    // Untagged, unplaced, private and unknown-zone are the state EVERY photo
    // arrives in. Badging them painted three chips on every tile of a fresh
    // library and told nobody anything; the counts live in the toolbar now,
    // where they are also filters. "In 2 galleries" went for the same reason:
    // it was on every photo of a library that is being shared, which is all of
    // them once this is used for what it is for.
    expect(container.querySelectorAll(".marks > *")).toHaveLength(1);
    // A photo nobody else can see is worth a mark where the others CAN be
    // seen, and App is who knows that.
    return rerender({ alone: true }).then(() => {
      expect(screen.getAllByTitle("Only you can see this")).toHaveLength(1);
      expect(cell("09:40").querySelector(".alone")).not.toBeNull();
    });
  });
  it("shows how many people looked at each photo, and marks the best-watched one", () => {
    const seen = [
      { ...ms[0], id: "a", views: 3 },
      { ...ms[1], id: "b", views: 11 },
      { ...ms[1], id: "c", t: "2026-03-14T10:40:00+08:00", views: 0 },
    ];
    const { container } = render(MomentList, { moments: seen });
    const counts = [...container.querySelectorAll(".seen")].map((e) => e.textContent.trim());
    // Nobody has opened the third: no "0", because a zero on a photo reads as
    // a verdict rather than a count.
    expect(counts).toEqual(["3", "11"]);
    expect(screen.getByTitle(/best-watched/)).toHaveTextContent("11");
    expect(container.querySelectorAll(".seen.best")).toHaveLength(1);
  });
  it("...and marks nothing when every photo has been watched the same amount", () => {
    // There is no "most viewed" then, and marking them all would be the same
    // noise as badging every tile with what they have in common.
    const { container } = render(MomentList, { moments: [{ ...ms[0], id: "a", views: 4 }, { ...ms[1], id: "b", views: 4 }] });
    expect(screen.queryByTitle(/best-watched/)).toBeNull();
    expect(container.querySelectorAll(".seen")).toHaveLength(2);
    expect(container.querySelectorAll(".seen.best")).toHaveLength(0);
  });
  it("heads each day with a date somebody would say out loud, and where that day was", () => {
    render(MomentList, { moments: ms });
    expect(screen.getByRole("heading", { name: "Sat 14 March Chinatown" })).toBeInTheDocument();
    expect(screen.queryByText("2026-03-14")).toBeNull();
  });
  it("lays every photo out in its own shape, so none of them is cropped", () => {
    // They were squares, which cut the head off every upright photo.
    render(MomentList, { moments: [ms[0], { ...clip, media: { ...clip.media, w: 1600, h: 900 } }] });
    expect(cell("08:40").style.getPropertyValue("--ar")).toBe("0.75");
    expect(Number(cell("10:40").style.getPropertyValue("--ar"))).toBeCloseTo(16 / 9);
  });
  it("a press opens a photo; while choosing, it chooses", async () => {
    const onOpen = vi.fn(), onPick = vi.fn();
    const { rerender } = render(MomentList, { moments: ms, onOpen, onPick });
    // Nothing is pressed or unpressed when nothing is being chosen.
    expect(cell("08:40")).not.toHaveAttribute("aria-pressed");
    await fireEvent.click(cell("08:40"));
    expect(onOpen).toHaveBeenCalledWith("a"); expect(onPick).not.toHaveBeenCalled();
    await rerender({ selectMode: true, selection: new SvelteSet(["a"]) });
    // The cells are buttons, not list items: a <button> cannot be a listitem,
    // and listitem does not support aria-pressed -- which is the state that
    // tells a screen reader whether a photo is selected.
    expect(cell("08:40")).toHaveAttribute("aria-pressed", "true");
    expect(cell("09:40")).toHaveAttribute("aria-pressed", "false");
    await fireEvent.click(cell("09:40"));
    expect(onPick).toHaveBeenCalledWith("b", false); expect(onOpen).toHaveBeenCalledTimes(1);
  });
  it("starts choosing the way each device already does it: hold it down, or hold the key", async () => {
    vi.useFakeTimers();
    try {
      const onOpen = vi.fn(), onPick = vi.fn();
      render(MomentList, { moments: ms, onOpen, onPick });
      const touch = { pointerType: "touch", clientX: 50, clientY: 50 };
      const at = (type, more = {}) => fireEvent(cell("08:40"), Object.assign(new Event(type, { bubbles: true }), touch, more));
      await at("pointerdown"); vi.advanceTimersByTime(500);
      expect(onPick).toHaveBeenCalledWith("a");
      await at("pointerup"); await fireEvent.click(cell("08:40"));
      expect(onOpen).not.toHaveBeenCalled();                              // letting go is the end of that press, not another
      expect(onPick).toHaveBeenCalledTimes(1);
      // A finger that moves is scrolling the wall, not holding a photo.
      await at("pointerdown"); await at("pointermove", { clientY: 90 }); vi.advanceTimersByTime(500);
      expect(onPick).toHaveBeenCalledTimes(1);
      await fireEvent.click(cell("09:40"), { shiftKey: true });
      expect(onPick).toHaveBeenLastCalledWith("b", true);
    } finally { vi.useRealTimers(); }
  });
  it("a whole day is one press", async () => {
    const onPickDay = vi.fn();
    render(MomentList, { moments: ms, selectMode: true, selection: new SvelteSet(["a", "b"]), onPickDay });
    const day = within(screen.getByRole("heading")).getByRole("button", { name: "Sat 14 March" });
    expect(day).toHaveAttribute("aria-pressed", "true");
    await fireEvent.click(day);
    expect(onPickDay).toHaveBeenCalledWith(["a", "b"]);
  });
});
