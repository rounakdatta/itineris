import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";
import { tick } from "svelte";
vi.mock("../admin/lib/api.js", async (orig) => {
  const m = await orig();
  return { ...m, api: { ...m.api,
    resolveLink: vi.fn(async () => ({ name: "Zahrat Lebnan - Defence St", lat: 24.471235, lng: 54.371235, cid: "5", mapsUrl: "https://maps.google.com/?cid=5" })),
    searchPlaces: vi.fn(async () => ({ places: [{ placeId: "ChIJyamo", name: "Yamo", address: "3406 18th St, San Francisco", lat: 37.7619, lng: -122.4194, rating: 4.5, ratingCount: 1204, type: "Burmese restaurant", mapsUri: "https://maps.google.com/?cid=77" }] })),
  } };
});
import { api } from "../admin/lib/api.js";
import MapPicker from "../admin/MapPicker.svelte";

const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => vi.restoreAllMocks());

describe("MapPicker", () => {
  it("finds a place by name (on Enter, one request) and hands back coordinates and the name", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => [
      { lat: "37.7614", lon: "-122.4118", name: "Tartine Manufactory", display_name: "Tartine Manufactory, 595, Alabama Street, San Francisco" },
      { lat: "37.7", lon: "-122.4", name: "Tartine Bakery", display_name: "Tartine Bakery, Guerrero Street, San Francisco" },
    ] });
    const onChange = vi.fn(), onPlace = vi.fn();
    render(MapPicker, { lat: null, lng: null, onChange, onPlace });
    const q = screen.getByLabelText("Search a place");
    await fireEvent.input(q, { target: { value: "tartine" } });
    await fireEvent.input(q, { target: { value: "tartine manuf" } });
    expect(fetch).not.toHaveBeenCalled();                      // never per keystroke
    await fireEvent.keyDown(q, { key: "Enter" }); await flush(); await tick();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toContain("q=tartine%20manuf");
    expect(screen.getByRole("listbox", { name: "Places found" })).toBeInTheDocument();
    expect(screen.getByText(/OpenStreetMap Nominatim/)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("option", { name: /Tartine Manufactory/ }));
    expect(onChange).toHaveBeenCalledWith(37.7614, -122.4118);
    expect(onPlace).toHaveBeenCalledWith("Tartine Manufactory");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(q.value).toBe("");
  });
  it("a pasted Google Maps link is resolved by the server and hands back the exact place + link", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const onChange = vi.fn(), onPlace = vi.fn(), onLink = vi.fn();
    render(MapPicker, { lat: null, lng: null, onChange, onPlace, onLink });
    const q = screen.getByLabelText("Search a place");
    await fireEvent.input(q, { target: { value: "Zahrat Lebnan https://maps.app.goo.gl/AbC?g_st=ic" } });
    await fireEvent.keyDown(q, { key: "Enter" }); await flush(); await tick();
    expect(api.resolveLink).toHaveBeenCalledWith("https://maps.app.goo.gl/AbC?g_st=ic");
    expect(fetch).not.toHaveBeenCalled();                                    // not Nominatim
    expect(onChange).toHaveBeenCalledWith(24.471235, 54.371235);
    expect(onPlace).toHaveBeenCalledWith("Zahrat Lebnan - Defence St");
    expect(onLink).toHaveBeenCalledWith("https://maps.google.com/?cid=5");
    expect(screen.getByRole("status")).toHaveTextContent("From Google Maps: Zahrat Lebnan - Defence St");
    expect(q.value).toBe("");
  });
  it("with a Places key on the server, search goes to Google and a pick carries the Place ID and rating", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const onChange = vi.fn(), onPlace = vi.fn(), onLink = vi.fn(), onPick = vi.fn();
    render(MapPicker, { lat: 1.28, lng: 103.84, placesEnabled: true, onChange, onPlace, onLink, onPick });
    await fireEvent.input(screen.getByLabelText("Search a place"), { target: { value: "yamo" } });
    await fireEvent.keyDown(screen.getByLabelText("Search a place"), { key: "Enter" }); await flush(); await tick();
    expect(api.searchPlaces).toHaveBeenCalledWith("yamo", { lat: 1.28, lng: 103.84 });
    expect(fetch).not.toHaveBeenCalled();                                    // not Nominatim
    const opt = screen.getByRole("option", { name: /Yamo/ });
    expect(opt).toHaveTextContent("4.5★(1,204)"); expect(opt).toHaveTextContent("3406 18th St");
    await fireEvent.click(opt);
    expect(onChange).toHaveBeenCalledWith(37.7619, -122.4194);
    expect(onPlace).toHaveBeenCalledWith("Yamo");
    expect(onLink).toHaveBeenCalledWith("https://maps.google.com/?cid=77");
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ placeId: "ChIJyamo", google: expect.objectContaining({ rating: 4.5 }) }));
  });
  it("your places are one tap away, and put every photo on the same pin", async () => {
    const onPick = vi.fn(), onChange = vi.fn();
    render(MapPicker, { lat: null, lng: null, known: [{ key: "g:ChIJyamo", name: "Yamo", lat: 37.7619, lng: -122.4194, placeId: "ChIJyamo", mapsUrl: "https://maps.google.com/?cid=77", google: { placeId: "ChIJyamo", rating: 4.5 }, count: 3 }], onChange, onPick });
    // They look like what they are; the heading is for people who cannot see that.
    expect(screen.getByRole("group", { name: "Your places" })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: /Yamo/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ placeId: "ChIJyamo", name: "Yamo" }));
    expect(onChange).toHaveBeenCalledWith(37.7619, -122.4194);
  });
  it("a few letters find somewhere you have been, without asking anybody", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const place = (name) => ({ key: name, name, lat: 1, lng: 2, placeId: null, mapsUrl: null, google: null, count: 1 });
    render(MapPicker, { lat: null, lng: null, known: ["Yamo", "Tartine Manufactory", "Dolores Park"].map(place), onChange: vi.fn() });
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();     // nothing to search for yet
    await fireEvent.input(screen.getByLabelText("Search a place"), { target: { value: "tart" } });
    expect([...document.querySelectorAll(".known button")].map((b) => b.textContent.trim())).toEqual(["Tartine Manufactory"]);
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("the photo itself is what stands on the map, as it will for everybody", async () => {
    render(MapPicker, { lat: 1.28, lng: 103.84, shot: "/media/a.webp", onChange: vi.fn() }); await flush(); await tick();
    expect(document.querySelector(".picker .gpin img").getAttribute("src")).toBe("/media/a.webp");
  });
  it("a spot chosen by hand unpins", async () => {
    const onPick = vi.fn();
    render(MapPicker, { lat: 1.28, lng: 103.84, onChange: vi.fn(), onPick }); await flush(); await tick();
    const map = (await import("maplibre-gl")).default.Map.instances.at(-1);
    map.handlers.click[0]({ lngLat: { lat: 1.3, lng: 103.9 } });
    expect(onPick).toHaveBeenCalledWith(null);
  });
  it("choosing a spot any other way clears the exact link", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => [{ lat: "1", lon: "2", name: "Somewhere", display_name: "Somewhere, Else" }] });
    const onLink = vi.fn();
    render(MapPicker, { lat: null, lng: null, onChange: vi.fn(), onLink });
    await fireEvent.input(screen.getByLabelText("Search a place"), { target: { value: "somewhere" } });
    await fireEvent.click(screen.getByRole("button", { name: "Search" })); await flush(); await tick();
    await fireEvent.click(screen.getByRole("option", { name: /Somewhere/ }));
    expect(onLink).toHaveBeenCalledWith(null);
  });
  it("says when nothing was found", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => [] });
    render(MapPicker, { lat: null, lng: null, onChange: vi.fn() });
    await fireEvent.input(screen.getByLabelText("Search a place"), { target: { value: "zzzz" } });
    await fireEvent.click(screen.getByRole("button", { name: "Search" })); await flush(); await tick();
    expect(screen.getByRole("status")).toHaveTextContent("Nothing found for “zzzz”");
  });
  it("uses the device's location, and says how precise it is", async () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (ok) => ok({ coords: { latitude: 1.2831, longitude: 103.8441, accuracy: 20 } }) } });
    const onChange = vi.fn();
    render(MapPicker, { lat: null, lng: null, onChange });
    await fireEvent.click(screen.getByRole("button", { name: /My location/ })); await flush(); await tick();
    expect(onChange).toHaveBeenCalledWith(1.2831, 103.8441);
    expect(screen.getByRole("status")).toHaveTextContent("±20 m");
  });
  it("a denied permission is explained, not swallowed", async () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (_, fail) => fail({ code: 1 }) } });
    render(MapPicker, { lat: null, lng: null, onChange: vi.fn() });
    await fireEvent.click(screen.getByRole("button", { name: /My location/ })); await flush(); await tick();
    expect(screen.getByRole("status")).toHaveTextContent(/denied/);
  });
});
