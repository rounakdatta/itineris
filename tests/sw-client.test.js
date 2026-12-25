import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { registerServiceWorker } from "../src/lib/sw-client.js";

let fake;
beforeEach(() => {
  fake = { controller: null, listeners: {}, update: vi.fn(async () => {}) };
  fake.register = vi.fn(async () => ({ update: fake.update }));
  fake.addEventListener = (t, fn) => (fake.listeners[t] ??= []).push(fn);
  Object.defineProperty(navigator, "serviceWorker", { value: fake, configurable: true });
  document.body.innerHTML = "";
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());
const controllerChange = () => fake.listeners.controllerchange?.forEach((fn) => fn());

describe("page side of the worker", () => {
  it("first install is silent", async () => {
    registerServiceWorker("/sw.js");
    expect(fake.register).toHaveBeenCalledWith("/sw.js", undefined);
    controllerChange();
    expect(document.getElementById("itineris-update")).toBeNull();
  });
  it("a new version taking over an open page offers one reload button, once it has finished activating", () => {
    fake.controller = { state: "activated", scriptURL: "https://x/creator/sw.js" };
    registerServiceWorker("/creator/sw.js", { scope: "/creator/" });
    expect(fake.register).toHaveBeenCalledWith("/creator/sw.js", { scope: "/creator/" });
    let onState = null;
    fake.controller = { state: "activating", scriptURL: "https://x/creator/sw.js", addEventListener: (t, fn) => (onState = fn) };
    controllerChange();
    expect(document.getElementById("itineris-update")).toBeNull();        // still clearing old caches
    fake.controller.state = "activated"; onState();
    controllerChange(); fake.controller.state = "activated"; onState();   // a second announcement adds nothing
    const buttons = document.querySelectorAll("#itineris-update");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent("Updated · Reload");
  });
  it("the page changing hands from the journal's worker to the creator's is not a new version", () => {
    // Every new creator's first visit: "/" is held by the journal's worker, and
    // /creator then gets one of its own. Nothing was updated.
    fake.controller = { state: "activated", scriptURL: "https://x/sw.js" };
    registerServiceWorker("/creator/sw.js", { scope: "/creator/" });
    fake.controller = { state: "activated", scriptURL: "https://x/creator/sw.js" };
    controllerChange();
    expect(document.getElementById("itineris-update")).toBeNull();
    // ...but the next one of its own is.
    fake.controller = { state: "activated", scriptURL: "https://x/creator/sw.js" };
    controllerChange();
    expect(document.getElementById("itineris-update")).not.toBeNull();
  });
  it("every page load asks for a new version straight away, not in an hour", async () => {
    // Navigations come from the versioned shell cache, so until a new worker
    // activates the visitor keeps getting the previous build -- and never sees
    // the reload pill either, because the controller never changes.
    registerServiceWorker("/sw.js");
    await Promise.resolve(); await Promise.resolve();
    expect(fake.update).toHaveBeenCalledTimes(1);   // before any timer has run
  });
  it("long-lived pages keep checking for updates", async () => {
    registerServiceWorker("/sw.js");
    await Promise.resolve(); await Promise.resolve();
    expect(fake.update).toHaveBeenCalledTimes(1);   // the one on load
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(fake.update).toHaveBeenCalledTimes(2);   // ...and one an hour later
  });
});
