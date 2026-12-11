// Aritmetika uang memakai BigInt dengan skala tetap, tanpa floating point.
const S4 = 10000n; // numeric(19,4)
const S6 = 1000000n; // rate 6 desimal

export function toScaled(value, scale) {
  const digits = scale === S4 ? 4 : 6;
  const str = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) throw new Error(`Nilai angka tidak valid: ${value}`);
  const neg = str.startsWith('-');
  const [i, f = ''] = str.replace('-', '').split('.');
  const frac = (f + '0'.repeat(digits)).slice(0, digits);
  const n = BigInt(i) * scale + BigInt(frac || '0');
  return neg ? -n : n;
}
export const money = (v) => toScaled(v, S4);
export const rate = (v) => toScaled(v, S6);

export function fmt4(n) {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const s = (a / S4).toString() + '.' + (a % S4).toString().padStart(4, '0');
  return (neg ? '-' : '') + s;
}

/** round half up ke `places` desimal (0 untuk IDR), hasil tetap berskala 1e4. */
export function roundTo(n, places) {
  const unit = 10n ** BigInt(4 - places);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const r = ((a + unit / 2n) / unit) * unit;
  return neg ? -r : r;
}

export const mulRate = (amount4, rate6) => (amount4 * rate6) / S6;
export const currencyPlaces = (code) => (['IDR', 'JPY', 'KRW', 'VND'].includes(code) ? 0 : 2);
