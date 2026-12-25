import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";

vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  return { ...m, api: { ...m.api, createGallery: vi.fn(async (b) => ({ id: "newgallery12", ...b })), patchGallery: vi.fn(async () => ({})), removeGallery: vi.fn(async () => ({})) } };
});
import { api } from "../admin/lib/api.js";
import GalleryList from "../admin/GalleryList.svelte";
import GalleryForm from "../admin/GalleryForm.svelte";

beforeEach(() => vi.clearAllMocks());
const flush = () => new Promise((r) => setTimeout(r, 0));
const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
const photo = (id, day, more = {}) => ({ id, t: `2026-03-${day}T09:00:00+08:00`, place: "", tags: [], galleries: [], media: { src: `media/${id}.webp`, thumb: `media/${id}-t.webp`, w: 3, h: 4 }, ...more });
const galleries = [{ id: "sg2026demo", title: "Singapore", description: "Five days and a lot of coffee", home: true, count: 20, trackCount: 3, trackIds: ["t1"], momentIds: [] }];

describe("GalleryList", () => {
  it("creates a gallery; the first one becomes home", async () => {
    const onChange = vi.fn();
    render(GalleryList, { galleries: [], onChange });
    await press("New gallery");
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Friends" } });
    await press("Create"); await flush();
    expect(api.createGallery).toHaveBeenCalledWith({ title: "Friends", slug: null, description: "", home: true });
    expect(onChange).toHaveBeenCalled();
  });
  it("a first gallery starts with the whole library in it, unless told otherwise", async () => {
    // One that comes out empty, with "now go back and select them" left unsaid,
    // is where somebody gives up.
    render(GalleryList, { galleries: [], moments: [photo("a", 14), photo("b", 15)] });
    await press("Make your first gallery");
    expect(screen.getByRole("checkbox", { name: "Start it with all 2 photos" })).toBeChecked();
    await fireEvent.input(screen.getByLabelText("Title"), { target: { value: "Friends" } });
    await press("Create"); await flush();
    expect(api.createGallery).toHaveBeenCalledWith(expect.objectContaining({ title: "Friends", momentIds: ["a", "b"] }));
  });
  it("a card reads like the page it opens: its name, when, where, how many, and the link", () => {
    const g = { ...galleries[0], momentIds: ["b", "a"] };
    render(GalleryList, { galleries: [g], moments: [photo("a", 14, { place: "Chinatown" }), photo("b", 16, { place: "Merlion" })], onChange: () => {} });
    expect(screen.getByRole("heading", { name: "Singapore" })).toBeInTheDocument();
    expect(screen.getByText("14–16 March, 2 places, 20 photos, 3 routes")).toBeInTheDocument();
    expect(screen.getByText("Five days and a lot of coffee")).toBeInTheDocument();
    // The host is dimmed and the name is emphasised, so the link is two
    // elements now; what matters is that the whole thing still reads right.
    expect(screen.getByRole("code")).toHaveTextContent(/^localhost:3000\/g\/sg2026demo$/);
    expect(screen.getByRole("link", { name: /Open/ })).toHaveAttribute("href", "http://localhost:3000/g/sg2026demo");
  });
  it("...and carries its photographs, in the order they were taken, which open it", async () => {
    // Cards were words on a grey box: three galleries looked like three rows of
    // a settings page, and nobody could tell which trip was which at a glance.
    const onShow = vi.fn();
    const { container } = render(GalleryList, { galleries: [{ ...galleries[0], momentIds: ["b", "a"] }], moments: [photo("a", 14), photo("b", 16)], onShow });
    expect([...container.querySelectorAll(".prints img")].map((i) => i.getAttribute("src"))).toEqual(["/media/a-t.webp", "/media/b-t.webp"]);
    await press("Show the photos in Singapore");
    expect(onShow).toHaveBeenCalledWith("sg2026demo");
  });
  it("the one just made is the first one down", () => {
    const g = (id, title, createdAt) => ({ ...galleries[0], id, title, createdAt, home: false });
    render(GalleryList, { galleries: [g("a", "Oldest", "2026-01-01T00:00:00Z"), g("c", "Newest", "2026-03-01T00:00:00Z"), g("b", "Middle", "2026-02-01T00:00:00Z")] });
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Newest", "Middle", "Oldest"]);
  });
  it("everything about it is behind one Edit: the walk, the front page, the routes", async () => {
    // These were six buttons on every card, each firing the moment it was
    // touched. "Unset home" was next to Delete.
    const onChange = vi.fn();
    render(GalleryList, { galleries, owner: true, tracks: [{ id: "t1", name: "Bay loop" }, { id: "t2", name: "East Coast" }], onChange });
    expect(screen.getByText(/This is your front page/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "East Coast" })).toBeNull();
    await press("Edit Singapore");
    expect(screen.getByLabelText("Title")).toHaveValue("Singapore");
    expect(screen.getByRole("button", { name: "Bay loop" })).toHaveAttribute("aria-pressed", "true");
    await press("East Coast");
    await fireEvent.click(screen.getByRole("checkbox", { name: /Draw the walk between places/ }));
    await fireEvent.click(screen.getByRole("checkbox", { name: /Make this the front page/ }));
    expect(api.patchGallery).not.toHaveBeenCalled();                       // nothing happens until Save
    await press("Save"); await flush();
    expect(api.patchGallery).toHaveBeenCalledTimes(1);
    expect(api.patchGallery).toHaveBeenCalledWith("sg2026demo", { title: "Singapore", description: "Five days and a lot of coffee", slug: null, route: true, home: false, trackIds: ["t1", "t2"] });
    expect(onChange).toHaveBeenCalled();
  });
  it("the front page is only offered to the person whose site this is", async () => {
    render(GalleryList, { galleries, owner: false });
    expect(screen.queryByText(/This is your front page/)).toBeNull();
    await press("Edit Singapore");
    expect(screen.queryByRole("checkbox", { name: /front page/ })).toBeNull();
    // ...and saving does not touch it on the way past.
    await press("Save"); await flush();
    expect(api.patchGallery.mock.calls[0][1]).not.toHaveProperty("home");
  });
  it("delete is inside Edit, asks on the page, and says what is kept", async () => {
    vi.stubGlobal("confirm", () => { throw new Error("window.confirm is not a design"); });
    render(GalleryList, { galleries, onChange: () => {} });
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    await press("Edit Singapore");
    await press("Delete gallery");
    expect(screen.getByRole("alert")).toHaveTextContent("The link stops working. Photos stay in your library.");
    // The question stands alone: Save beside it would be a third answer to it.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await press("Keep it");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(api.removeGallery).not.toHaveBeenCalled();
    await press("Delete gallery");
    await press("Delete"); await flush();
    expect(api.removeGallery).toHaveBeenCalledWith("sg2026demo");
  });
});

describe("GalleryForm", () => {
  it("the suggested name follows the photos as they arrive, and stops the moment somebody types", async () => {
    const { rerender } = render(GalleryForm, { momentIds: ["a"], suggested: "14 March" });
    const title = screen.getByLabelText("Title");
    expect(title).toHaveValue("14 March");
    await rerender({ momentIds: ["a", "b"], suggested: "14–16 March" });
    expect(title).toHaveValue("14–16 March");
    await fireEvent.input(title, { target: { value: "Singapor" } });
    await rerender({ momentIds: ["a", "b", "c"], suggested: "14–18 March" });
    expect(title).toHaveValue("Singapor");
    // Emptied on purpose is still theirs: it does not fill itself back in.
    await fireEvent.input(title, { target: { value: "" } });
    await rerender({ suggested: "14–19 March" });
    expect(title).toHaveValue("");
  });
  it("the walk is off until somebody asks for it", async () => {
    render(GalleryForm, { momentIds: ["a"], suggested: "14 March" });
    await press("Create"); await flush();
    expect(api.createGallery.mock.calls[0][0]).not.toHaveProperty("route");
    await press(/its own web address, the walk/);
    expect(screen.getByRole("checkbox", { name: /Draw the walk/ })).not.toBeChecked();
    await fireEvent.click(screen.getByRole("checkbox", { name: /Draw the walk/ }));
    await press("Create"); await flush();
    expect(api.createGallery.mock.calls[1][0]).toMatchObject({ route: true, momentIds: ["a"] });
  });
  it("a web address that cannot be one says why, and cannot be saved", async () => {
    render(GalleryForm, { momentIds: ["a"], suggested: "Rome", more: true });
    const address = screen.getByLabelText("Web address");
    // Offered, never filled in: a link somebody is going to send should be one
    // they chose.
    expect(address).toHaveValue(""); expect(address).toHaveAttribute("placeholder", "rome");
    await fireEvent.input(address, { target: { value: "creator" } });
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
    expect(address).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await fireEvent.input(address, { target: { value: "roma2026" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Create"); await flush();
    expect(api.createGallery).toHaveBeenCalledWith(expect.objectContaining({ slug: "roma2026" }));
  });
  it("a refusal from the server is said on the form, with the words still in it", async () => {
    api.createGallery.mockImplementation(async () => { throw new Error("that name is taken"); });
    const onSaved = vi.fn();
    render(GalleryForm, { momentIds: ["a"], suggested: "Rome", onSaved });
    await press("Create"); await flush();
    expect(screen.getByRole("alert")).toHaveTextContent("that name is taken");
    expect(screen.getByLabelText("Title")).toHaveValue("Rome");
    expect(onSaved).not.toHaveBeenCalled();
    api.createGallery.mockImplementation(async (b) => ({ id: "newgallery12", ...b }));
  });
});
