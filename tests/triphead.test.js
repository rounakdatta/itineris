import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";
import { tick } from "svelte";
import TripHead from "../src/components/TripHead.svelte";
import Dock from "../src/components/Dock.svelte";
import Itinerary from "../src/components/Itinerary.svelte";
import { trip } from "../src/lib/trip.svelte.js";
import { markSeen, resetSeen } from "../src/lib/seen.svelte.js";
import { walkKey } from "../server/route.js";
import { moments, tracks } from "./fixtures.js";

const pop = () => new Promise((r) => { window.addEventListener("popstate", () => r(), { once: true }); setTimeout(r, 300); });
beforeEach(() => {
  resetSeen(); history.replaceState(null, "", "/g/abc");
  Object.assign(trip, { moments: structuredClone(moments), tracks: structuredClone(tracks), status: "ready", galleryId: "g1", title: "Singapore, slowly", description: "Two days of eating.", facets: [], focusId: null, storyIndex: -1, view: "map", route: false, walks: {}, handoff: false, nearKey: null, finished: false });
});

describe("the head of a trip", () => {
  it("says whose trip it is, when it was, what they wrote about it, and what to press", () => {
    const { container } = render(TripHead);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Singapore, slowly/);
    expect(container.querySelector(".when").textContent.replace(/\s+/g, " ").trim()).toMatch(/^14–15 March( \d{4})? ?· ?3 places$/);
    expect(container.querySelector(".about")).toHaveTextContent("Two days of eating.");
    expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
  });
  it("the button remembers where this visitor got to", async () => {
    render(TripHead);
    markSeen("a"); await tick();
    await fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(trip.storyMoment.id).toBe("b");
    trip.closeStory(); ["b", "c", "d"].forEach(markSeen); await tick();
    await fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(trip.storyMoment.id).toBe("a");
  });
  it("having just watched it all, the thing to do is send it to somebody", async () => {
    render(TripHead);
    trip.openStory("d"); trip.finishStory(); await tick();
    expect(trip.storyOpen).toBe(false);
    expect(screen.getByRole("button", { name: /Share this trip/ })).toHaveClass("sign");
    expect(screen.getByRole("button", { name: "Replay" })).not.toHaveClass("sign");
  });
  it("photos that are on no pin ride on the mark, and only then is it a button", async () => {
    const { container } = render(TripHead);
    const ring = container.querySelector(".mine-story");
    expect(ring).toHaveAccessibleName("Open the photo that isn't on the map");
    expect(ring).not.toHaveClass("seen");
    markSeen("d"); await tick(); expect(ring).toHaveClass("seen");
    trip.moments = trip.moments.filter((m) => m.id !== "d"); await tick();
    expect(container.querySelector(".mine-story")).toBeNull(); expect(container.querySelector(".brand .mark")).not.toBeNull();
  });
});

describe("the itinerary", () => {
  const text = (el) => el.textContent.replace(/\s+/g, " ").trim();
  it("is the days, the stops in each, and the walk between them", () => {
    trip.route = true; trip.walks = { [walkKey(moments[0], moments[1])]: { m: 820, p: "" } };
    trip.moments[1].google = { placeId: "ChIJ", rating: 4.4, ratingCount: 1200 };
    const { container } = render(Itinerary);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Sat 14 March", "Sun 15 March", "Also on this trip"]);
    const stops = [...container.querySelectorAll(".stop")];
    expect(stops.map((s) => [s.querySelector(".n")?.textContent, s.querySelector("h3").textContent.trim()])).toEqual([["1", "Chinatown"], ["2", "Maxwell"], ["3", "Merlion"]]);
    expect(text(stops[1])).toMatch(/0\.8 km/); expect(stops[2].querySelector(".walk")).toBeNull();
    expect(stops[1].querySelector(".rate")).toHaveTextContent("4.4★");
    expect(stops[1].querySelector('a[target="_blank"]')).toHaveAccessibleName("Maxwell in Google Maps");
    expect(container.querySelector('.loose [data-shot="d"]')).not.toBeNull();
  });
  it("pressing a stop takes the map there; pressing a photo opens it", async () => {
    let picked = 0;
    const { container } = render(Itinerary, { props: { onPick: () => picked++ } });
    await fireEvent.click(screen.getByRole("button", { name: "Merlion" }));
    expect(trip.focusId).toBe("c"); expect(trip.storyOpen).toBe(false); expect(picked).toBe(1);
    expect(container.querySelector('.stop[data-place="merlion"]')).toHaveClass("on");
    await fireEvent.click(container.querySelector('[data-shot="b"]'));
    expect(trip.storyMoment.id).toBe("b");
  });
  it("a filter that matches nothing says so", async () => {
    render(Itinerary);
    trip.facets = ["nature"]; await tick();
    expect(trip.visibleMoments).toHaveLength(0);
    expect(screen.getByText("Nothing matches this filter.")).toBeInTheDocument();
  });
});

describe("the sheet on a phone", () => {
  const sheet = () => screen.queryByRole("dialog", { name: "Itinerary" });
  const open = async () => { await fireEvent.click(screen.getByRole("button", { name: /3 places/ })); await tick(); };
  it("the count of places is the way in, and Escape, Back, the cross and the shade are all ways out", async () => {
    const { container } = render(Dock);
    expect(sheet()).toBeNull();
    for (const leave of [
      () => fireEvent.keyDown(window, { key: "Escape" }),
      () => history.back(),
      () => fireEvent.click(screen.getByRole("button", { name: "Close the itinerary" })),
      () => fireEvent.click(container.querySelector(".shade")),
    ]) {
      await open(); expect(sheet()).not.toBeNull(); expect(document.activeElement).toBe(sheet());
      const gone = pop(); await leave(); await gone; await tick();
      expect(sheet()).toBeNull(); expect(history.state?.itinerisList).toBeUndefined();
    }
  });
  it("Escape with a photo open over it closes the photo, not the sheet as well", async () => {
    render(Dock); await open();
    trip.openStory("a"); await tick();
    await fireEvent.keyDown(window, { key: "Escape" }); await tick();
    expect(sheet()).not.toBeNull();
  });
  it("pressing a stop puts the sheet away, because the map is what it asked for", async () => {
    render(Dock); await open();
    const gone = pop(); await fireEvent.click(screen.getByRole("button", { name: "Merlion" })); await gone; await tick();
    expect(sheet()).toBeNull(); expect(trip.focusId).toBe("c");
  });
});
