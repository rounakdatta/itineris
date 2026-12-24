// What a stretch of a screenshot actually looks like. `box` is in fractions of
// the picture: [left, top, right, bottom].
import sharp from "sharp";

export async function band(png, [x0, y0, x1, y1]) {
  const { width, height } = await sharp(png).metadata();
  const area = { left: Math.round(width * x0), top: Math.round(height * y0), width: Math.round(width * (x1 - x0)), height: Math.round(height * (y1 - y0)) };
  const { data, info } = await sharp(png).extract(area).greyscale().raw().toBuffer({ resolveWithObject: true });
  let step = 0, sum = 0, n = 0;
  for (let y = 0; y < info.height; y++) for (let x = 1; x < info.width; x++) { const i = y * info.width + x; step += Math.abs(data[i] - data[i - 1]); sum += data[i]; n++; }
  // How much neighbours differ (a sharp photo does, a blurred one does not), and how light it is.
  return { contrast: +(step / n).toFixed(1), luma: Math.round(sum / n) };
}
