// Handing a trip to somebody. On a phone that is the phone's own share sheet,
// where their people already are. At a desk it is the clipboard, because the
// next thing that happens there is a paste.
export async function share({ url, title }, { nav = globalThis.navigator, touch = globalThis.matchMedia?.("(pointer: coarse)")?.matches ?? false } = {}) {
  if (touch && typeof nav?.share === "function") {
    try { await nav.share({ url, title }); return "shared"; }
    catch (e) {
      if (e?.name === "AbortError") return "dismissed";   // they changed their mind; nothing went wrong
    }
  }
  try { await nav.clipboard.writeText(url); return "copied"; }
  catch { return "failed"; }   // no permission, or no https: the caller shows the link itself
}

// The gallery's own address, or one photo's in it. Whatever the visitor had in
// the query (a campaign tag, a cache buster) is theirs and is left behind.
export const shareUrl = (loc = globalThis.location, momentId = null) => `${loc.origin}${loc.pathname}${momentId ? `#m/${momentId}` : ""}`;
