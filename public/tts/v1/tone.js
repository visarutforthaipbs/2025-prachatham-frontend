// What happens to a phrase after the model made it: is it complete, and does it sound clear and loud enough.
// Own code, no dependencies, so `npm test` can run it.

/** Seconds a phrase normally lasts per syllable. Measured: middle 0.28, 99 in 100 phrases between 0.21 and 0.45. */
const SHORTEST = 0.17, LONGEST = 0.55;

/** Each Thai syllable carries one tone mark. */
export const syllables = (p) => Math.max(1, (p.match(/[˥˦˧˨˩]+/g) ?? []).length);

/** Hard stop, in seconds, for a phrase that misses its end. */
export const longest = (p) => 1.5 + syllables(p) * LONGEST;

/** Now and then the model drops half a sentence or babbles on. Neither shows up as an error, only as a wrong length. */
export const complete = (p, sec) => syllables(p) < 6 || (sec >= syllables(p) * SHORTEST && sec < longest(p));

const GAIN_DB = 8, SHELF_HZ = 3000, SHELF_DB = 4, KNEE = 0.7, FADE = 0.004;

/** Float chunks -> 16-bit: lift the dull top end, raise the level evenly, round off peaks, no clicks at the ends. */
export function finish(chunks, n, rate) {
  // high shelf (RBJ cookbook)
  const A = 10 ** (SHELF_DB / 40), w = (2 * Math.PI * SHELF_HZ) / rate, c = Math.cos(w), q = 2 * Math.sqrt(A) * (Math.sin(w) / 2) * Math.sqrt((A + 1 / A) * (1 / 0.7 - 1) + 2);
  const a0 = A + 1 - (A - 1) * c + q, b0 = (A * (A + 1 + (A - 1) * c + q)) / a0, b1 = (-2 * A * (A - 1 + (A + 1) * c)) / a0, b2 = (A * (A + 1 + (A - 1) * c - q)) / a0;
  const a1 = (2 * (A - 1 - (A + 1) * c)) / a0, a2 = (A + 1 - (A - 1) * c - q) / a0, gain = 10 ** (GAIN_DB / 20), fade = Math.min(n >> 1, Math.round(rate * FADE));
  const out = new Int16Array(n); let k = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (const chunk of chunks) for (const x of chunk) {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y;
    let s = y * gain; const m = Math.abs(s);
    if (m > KNEE) s = Math.sign(s) * (KNEE + (1 - KNEE) * Math.tanh((m - KNEE) / (1 - KNEE)));
    out[k] = s * 32767 * Math.min(1, (k + 1) / fade, (n - k) / fade); k++;
  }
  return out;
}
