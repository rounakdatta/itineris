// The picture on a shared link: planCard()'s tiles, drawn. No words on it, on
// purpose. Every chat prints the title right underneath, and this server has
// no fonts to set one in.
import path from "node:path";
import sharp from "sharp";
import { CARD } from "./preview.js";

// It only ever opens what this server made itself; what somebody sent is opened
// elsewhere (see apart.js). One thread, and nothing kept.
sharp.concurrency(1);
sharp.cache(false);

const PAPER = "#fdfcf9";   // --paper in src/theme.css

export async function drawCard({ tiles }, dataDir) {
  const parts = [];
  // One after another: this shares a small pod with somebody's upload.
  for (const t of tiles) {
    const input = await sharp(path.join(dataDir, t.from), { failOn: "none" })
      .resize(t.w, t.h, { fit: "cover", position: sharp.strategy.attention })
      .toBuffer();
    parts.push({ input, left: t.x, top: t.y });
  }
  return sharp({ create: { width: CARD.w, height: CARD.h, channels: 3, background: PAPER } })
    .composite(parts).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
}

// One card at a time, and the newest plan for each gallery only. A gallery with
// no picture yet gets one straight away, because a new link is about to be
// sent; after that a change waits for a few quiet seconds, or an upload of
// forty photos would draw it forty times.
export class CardQueue {
  #wanted = new Map();
  #drawing = null;
  #timer = null;

  constructor({ draw, done, quiet = 5000 }) { Object.assign(this, { draw, done, quiet }); }

  want(token, plan, { first = false } = {}) {
    this.#wanted.set(token, { plan, due: first ? 0 : Date.now() + this.quiet });
    this.#next();
  }
  forget(token) { this.#wanted.delete(token); }

  #next() {
    if (this.#drawing) return;
    clearTimeout(this.#timer);
    const [token, { plan, due }] = [...this.#wanted].sort((a, b) => a[1].due - b[1].due)[0] ?? [null, {}];
    if (!token) return;
    const wait = due - Date.now();
    if (wait > 0) {
      this.#timer = setTimeout(() => this.#next(), wait);
      this.#timer.unref?.();   // never the reason a process stays up
      return;
    }
    this.#wanted.delete(token);
    this.#drawing = this.draw(plan).then((jpeg) => this.done(token, plan, jpeg))
      // No picture is a smaller preview, not an outage; the next change, or the
      // next start, asks again.
      .catch((e) => console.error(`card for ${token}: ${e.message}`))
      .finally(() => { this.#drawing = null; this.#next(); });
  }

  // Resolves when nothing is being drawn or waiting to be. For tests.
  async idle() {
    while (this.#drawing || this.#wanted.size) await (this.#drawing ?? new Promise((r) => setTimeout(r, 10)));
  }
}
