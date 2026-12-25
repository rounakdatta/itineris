// The page a stranger meets first. Everything on it is the product: the map,
// the pins and the story are the ones a gallery uses, on one made-up day.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import SignIn from "../admin/SignIn.svelte";
import Sample from "../admin/Sample.svelte";
import { moments, walks } from "../admin/sample/trip.js";
import { legsOf } from "../server/route.js";
import { FONTS } from "../server/caption.js";
import { trip } from "../src/lib/trip.svelte.js";

const me = { signedIn: false, google: true, signInUrl: "/creator/auth/google" };
const still = { matches: true };                                    // "I would rather things did not move"
beforeEach(() => {
  still.matches = true;
  vi.stubGlobal("matchMedia", (q) => ({ matches: /reduced-motion/.test(q) && still.matches, addEventListener() {}, removeEventListener() {} }));
  HTMLImageElement.prototype.decode = async () => {};
  // Enough of an animation to begin, last as long as it says, and end.
  Element.prototype.animate = (_, { duration = 0 } = {}) => { const a = { onfinish: null, cancel: () => clearTimeout(id) }, id = setTimeout(() => a.onfinish?.(), duration); return a; };
  history.replaceState(null, "", "/creator/");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); trip.closeStory(); Object.assign(trip, { moments: [], tracks: [], walks: {}, route: false, title: "", focusId: null, nearKey: null, status: "loading" }); });

describe("the sign-in page", () => {
  it("says what it is and offers one way in, before anything else has arrived", () => {
    const { container } = render(SignIn, { me });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Put your trip on the map.");
    expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", "/creator/auth/google?next=%2Fcreator%2F");
    // One thing on the page is the way, so the eye has one place to go.
    expect(container.querySelectorAll(".sign")).toHaveLength(1);
    expect(container.querySelector(".stage")).toBeNull();           // the example is still on its way
  });
  it("comes back to whatever was being looked at", () => {
    history.replaceState(null, "", "/creator/?text=https%3A%2F%2Fmaps.app.goo.gl%2FAbC#galleries");
    render(SignIn, { me });
    expect(new URL(screen.getByRole("link", { name: "Continue with Google" }).href).searchParams.get("next")).toBe("/creator/?text=https%3A%2F%2Fmaps.app.goo.gl%2FAbC#galleries");
  });
  it("coming back from Google without being signed in, says so once, and still leads where they were going", () => {
    history.replaceState(null, "", "/creator/?text=https%3A%2F%2Fmaps.app.goo.gl%2FAbC&trouble=again#galleries");
    const { unmount } = render(SignIn, { me });
    expect(screen.getByRole("alert")).toHaveTextContent("That didn’t go through. Please try once more.");
    // The word is out of the address: a reload does not say it again, and
    // neither does signing in properly.
    const clean = "/creator/?text=https%3A%2F%2Fmaps.app.goo.gl%2FAbC#galleries";
    expect(location.pathname + location.search + location.hash).toBe(clean);
    expect(new URL(screen.getByRole("link", { name: "Continue with Google" }).href).searchParams.get("next")).toBe(clean);
    unmount();
    history.replaceState(null, "", "/creator/?trouble=guest");
    render(SignIn, { me });
    expect(screen.getByRole("alert")).toHaveTextContent("isn’t on this site’s guest list");
  });
  it("...and never repeats what a link tells it to", () => {
    for (const word of ["Your account is locked, call 555", "constructor", "toString"]) {
      history.replaceState(null, "", `/creator/?trouble=${encodeURIComponent(word)}`);
      const { unmount } = render(SignIn, { me });
      expect(screen.queryByRole("alert")).toBeNull();
      unmount();
    }
  });
  it("says what went wrong, and what a server without Google expects instead", () => {
    const { unmount } = render(SignIn, { me: { ...me, error: "Google did not say who you are." } });
    expect(screen.getByRole("alert")).toHaveTextContent("Google did not say who you are.");
    unmount();
    render(SignIn, { me: { signedIn: false, google: false } });
    expect(screen.queryByRole("link", { name: /Google/ })).toBeNull();
    expect(screen.getByText(/expects a sign-in proxy/)).toBeInTheDocument();
  });
  it("the example opens on the first press, even one made before it had arrived", async () => {
    const { container } = render(SignIn, { me });
    await fireEvent.click(screen.getByRole("button", { name: "A day in Rome" }));
    const story = await screen.findByRole("dialog");
    expect(story.querySelector(".cap-host .cap")).toHaveTextContent("Here before the queues");
    // (jsdom keeps `inert` as a property and never writes the attribute.)
    expect(container.querySelector(".say").inert).toBe(true);       // the page behind it is out of reach
    trip.closeStory(); await tick();
    expect(container.querySelector(".say").inert).toBe(false);
  });
});

describe("a day in Rome", () => {
  it("is an ordinary gallery: a pin for each place, numbered, and the walk between them", async () => {
    const { container } = render(Sample);
    await waitFor(() => expect(container.querySelectorAll(".gpin")).toHaveLength(5));
    expect([...container.querySelectorAll(".gpin .n")].map((n) => n.textContent)).toEqual(["1", "2", "3", "4", "5"]);
    expect(container.querySelector(".map").dataset.legs).toBe("4");
    expect(screen.getByRole("link", { name: /OpenStreetMap/ })).toBeInTheDocument();
  });
  it("tells the truth about itself: every leg has a real distance, every face exists, in order", () => {
    const legs = legsOf(moments, walks);
    expect(legs).toHaveLength(4);
    // On the pavement, not as the crow flies: the figure walks round corners.
    for (const l of legs) { expect(l.metres).toBeGreaterThan(300); expect(l.path.length).toBeGreaterThan(5); }
    expect(moments.map((m) => m.t)).toEqual(moments.map((m) => m.t).sort());
    for (const m of moments) { expect(m.media.src).toBeTruthy(); expect(m.media.thumb).toBeTruthy(); expect(m.media.print).toBeTruthy(); for (const c of m.captions) expect(FONTS).toHaveProperty(c.font); }
  });
  it("left alone, somebody walks the route and each pin comes up as a photograph", async () => {
    still.matches = false;
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout", "Date"] });
    const { container } = render(Sample);
    const print = () => container.querySelector(".print .where")?.textContent ?? null, walking = () => !!container.querySelector(".walker");
    const until = async (is, ms = 12_000) => { for (let t = 0; t < ms && !is(); t += 100) await vi.advanceTimersByTimeAsync(100); return is(); };
    expect(await until(() => print() === "1Colosseum")).toBe(true);
    expect(walking()).toBe(false);
    expect(await until(walking)).toBe(true); expect(print()).toBeNull();     // one thing moves at a time
    expect(await until(() => print() === "2Trevi Fountain")).toBe(true);
    // Pressed while it is up, it is the real story, and the show stops for it.
    await fireEvent.click(container.querySelector(".print")); await tick();
    expect(trip.storyMoment.id).toBe("rome-3");
    await vi.advanceTimersByTimeAsync(3000);
    expect(walking()).toBe(false); expect(print()).toBeNull();
    // Closed, it goes on from there and not from the beginning.
    trip.closeStory(); await tick();
    expect(await until(() => !!print())).toBe(true); expect(print()).toBe("2Trevi Fountain");
  });
  it("...and for somebody who asked for less motion, nothing moves and nothing is missing", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout", "Date"] });
    const { container } = render(Sample);
    await vi.advanceTimersByTimeAsync(6000);
    expect(container.querySelector(".print")).toBeNull(); expect(container.querySelector(".walker")).toBeNull();
    expect(container.querySelectorAll(".gpin")).toHaveLength(5);
  });
});
