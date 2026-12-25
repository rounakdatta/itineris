// The figure in the mark, out on the map, walking a path. Somebody else keeps
// the time: `at(t)` puts it where it should be with that share of the walk done.
import { mount, unmount } from "svelte";
import Mark from "../components/Mark.svelte";
import { pointAlong } from "../../server/route.js";

export function setOff(engine, path, size = 40) {
  const el = document.createElement("div");
  el.className = "walker"; el.setAttribute("aria-hidden", "true"); el.setAttribute("role", "presentation");
  const body = mount(Mark, { target: el, props: { size, walking: true } });
  let was = pointAlong(path, 0);
  const stand = engine.mount(el, was, 2000);
  return {
    at(t) {
      const p = pointAlong(path, t * t * (3 - 2 * t));         // sets off, and arrives
      // Out of one door and in at the other, rather than standing on a photo.
      el.style.opacity = Math.max(0, Math.min(1, t / 0.14, (1 - t) / 0.12)).toFixed(2);
      if (Math.abs(p.lng - was.lng) > 1e-7) { el.classList.toggle("west", p.lng < was.lng); was = p; }
      stand.moveTo(p);
    },
    leave() { stand.remove(); unmount(body); },
  };
}
