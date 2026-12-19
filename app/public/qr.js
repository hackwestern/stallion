/**
 * A small QR code maker, enough for a sign-up link (up to 106 bytes).
 * Versions 1 to 5 at the lowest error correction, which is fine on a screen.
 */
const DATA = [19, 34, 55, 80, 108]; // data codewords per version
const CHECK = [7, 10, 15, 20, 26]; // error correction codewords per version

const multiply = (a, b) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((b >>> i) & 1) * a;
  }
  return z;
};

function checkBytes(data, count) {
  const divisor = Array(count).fill(0);
  divisor[count - 1] = 1;
  let root = 1;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] ?? 0);
    root = multiply(root, 2);
  }
  const rest = Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    divisor.forEach((d, i) => (rest[i] ^= multiply(d, factor)));
  }
  return rest;
}

/** @returns {boolean[][] | null} rows of dark squares, or null if the text is too long */
export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const index = DATA.findIndex((n) => bytes.length <= n - 2);
  if (index < 0) return null;

  // Byte mode (0100), the length, the text, then padding.
  const bits = [4, bytes.length >> 4, bytes.length & 15, ...bytes.flatMap((b) => [b >> 4, b & 15]), 0];
  const data = [];
  for (let i = 0; i < bits.length; i += 2) data.push((bits[i] << 4) | bits[i + 1]);
  for (let pad = 0xec; data.length < DATA[index]; pad ^= 0xec ^ 0x11) data.push(pad);
  const all = [...data, ...checkBytes(data, CHECK[index])];

  const size = 21 + index * 4;
  const dark = Array.from({ length: size }, () => Array(size).fill(false));
  const fixed = dark.map((row) => [...row]);
  const set = (x, y, on) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    dark[y][x] = on;
    fixed[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const square = (cx, cy, reach, light) => {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) set(cx + dx, cy + dy, !light.includes(Math.max(Math.abs(dx), Math.abs(dy))));
    }
  };
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, [2, 4]);
  if (index > 0) square(size - 7, size - 7, 2, [1]);

  // Which error correction level and mask this uses: L, mask 0.
  let rest = 8;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const format = ((8 << 10) | rest) ^ 0x5412;
  const bit = (i) => ((format >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);

  // Snake the data up and down, two columns at a time.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (fixed[y][x]) continue;
        const on = i < all.length * 8 && ((all[i >> 3] >>> (7 - (i & 7))) & 1) === 1;
        dark[y][x] = on !== ((x + y) % 2 === 0);
        i++;
      }
    }
  }
  return dark;
}
