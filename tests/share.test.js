import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";
import { tick } from "svelte";
import { share, shareUrl } from "../src/lib/share.js";
import ShareButton from "../src/components/ShareButton.svelte";

const link = { url: "https://trips.example/g/abc", title: "A week away" };
const clip = (fail = false) => ({ writeText: vi.fn(async () => { if (fail) throw new Error("denied"); }) });

describe("passing a trip on", () => {
  it("a phone gets its own share sheet; a desk gets the clipboard even where a sheet exists", async () => {
    const nav = { share: vi.fn(async () => {}), clipboard: clip() };
    expect(await share(link, { nav, touch: true })).toBe("shared"); expect(nav.share).toHaveBeenCalledWith(link);
    expect(await share(link, { nav, touch: false })).toBe("copied"); expect(nav.clipboard.writeText).toHaveBeenCalledWith(link.url);
    expect(nav.share).toHaveBeenCalledTimes(1);
  });
  it("closing the sheet is not a failure, and must not quietly copy instead", async () => {
    const nav = { share: vi.fn(async () => { throw Object.assign(new Error(), { name: "AbortError" }); }), clipboard: clip() };
    expect(await share(link, { nav, touch: true })).toBe("dismissed"); expect(nav.clipboard.writeText).not.toHaveBeenCalled();
  });
  it("a sheet that breaks falls back to the clipboard, and a clipboard that refuses says so", async () => {
    const broken = { share: vi.fn(async () => { throw new Error("NotAllowed"); }), clipboard: clip() };
    expect(await share(link, { nav: broken, touch: true })).toBe("copied");
    expect(await share(link, { nav: { clipboard: clip(true) }, touch: false })).toBe("failed");
    expect(await share(link, { nav: {}, touch: false })).toBe("failed");
  });
  it("the link is the gallery's or the photo's, without whatever the visitor arrived with", () => {
    const loc = { origin: "https://trips.example", pathname: "/rome", search: "?utm_source=x", hash: "#m/other" };
    expect(shareUrl(loc)).toBe("https://trips.example/rome");
    expect(shareUrl(loc, "m7")).toBe("https://trips.example/rome#m/m7");
  });
});

describe("the share button", () => {
  let nav;
  beforeEach(() => { nav = { clipboard: clip() }; vi.stubGlobal("navigator", nav); });
  afterEach(() => vi.unstubAllGlobals());
  it("says it was copied, out loud too, and then goes back to being a button", async () => {
    vi.useFakeTimers();
    render(ShareButton, { props: { url: link.url, title: link.title } });
    await fireEvent.click(screen.getByRole("button")); await tick(); await tick();
    expect(nav.clipboard.writeText).toHaveBeenCalledWith(link.url);
    expect(screen.getByRole("status")).toHaveTextContent("Link copied");
    vi.advanceTimersByTime(2300); await tick();
    expect(screen.getByRole("status")).toHaveTextContent("");
    vi.useRealTimers();
  });
  it("when nothing can be copied it hands over the link, selected, instead of an apology", async () => {
    nav.clipboard = clip(true);
    render(ShareButton, { props: { url: link.url } });
    await fireEvent.click(screen.getByRole("button")); await tick(); await tick();
    const field = screen.getByLabelText("Link to copy");
    expect(field.value).toBe(link.url); expect(field.selectionEnd).toBe(link.url.length);
    await fireEvent.keyDown(field, { key: "Escape" }); await tick();
    expect(screen.queryByLabelText("Link to copy")).toBeNull();
  });
  it("an icon on its own still has a name", () => {
    render(ShareButton, { props: { url: link.url, look: "icon", label: "Share this trip" } });
    expect(screen.getByRole("button", { name: "Share this trip" })).toBeInTheDocument();
  });
});
