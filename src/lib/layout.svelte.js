// Whether there is room for the itinerary BESIDE the map. A laptop has it; so
// does a phone on its side, which has width to spare and no height at all --
// a strip along the bottom there would leave a letterbox of map.
export const BESIDE = "(min-width: 900px), (min-width: 660px) and (max-height: 500px)";
class Layout {
  beside = $state(false);
  constructor(mm = globalThis.matchMedia) {
    const q = mm?.call(globalThis, BESIDE);
    if (!q) return;
    this.beside = q.matches === true;
    q.addEventListener?.("change", (e) => (this.beside = e.matches));
  }
}
export const layout = new Layout();
