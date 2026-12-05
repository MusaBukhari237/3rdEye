/** QR Code, version 5, level L. A single block holds up to 106 bytes. */
export function phoneCode(address: string): boolean[][] | null {
  const input = new TextEncoder().encode(address);
  if (input.length > 106) return null;
  const bits: number[] = [];
  const append = (value: number, width: number) => {
    for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  append(4, 4);
  append(input.length, 8);
  for (const byte of input) append(byte, 8);
  append(0, 4);
  const data = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => byte * 2 + bit, 0));
  for (let i = data.length; data.length < 108;) data.push((data.length - i) % 2 ? 0x11 : 0xec);

  const times = (a: number, b: number) => {
    let value = 0;
    while (b) {
      if (b & 1) value ^= a;
      a = (a << 1) ^ (a & 128 ? 0x11d : 0);
      b >>>= 1;
    }
    return value;
  };
  let divisor = [1];
  let root = 1;
  for (let i = 0; i < 26; i++) {
    divisor = [...divisor, 0].map((coefficient, j) => coefficient ^ times(divisor[j - 1] ?? 0, root));
    root = times(root, 2);
  }
  const remainder = new Array<number>(26).fill(0);
  for (const byte of data) {
    const head = byte ^ remainder.shift()!;
    remainder.push(0);
    for (let i = 0; i < 26; i++) remainder[i] = remainder[i]! ^ times(divisor[i + 1]!, head);
  }
  const code = [...data, ...remainder];
  const size = 37;
  const matrix = Array.from({ length: size }, () => new Array<boolean | undefined>(size));
  const set = (x: number, y: number, dark: boolean) => { if (x >= 0 && y >= 0 && x < size && y < size) matrix[y]![x] = dark; };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const distance = Math.max(Math.abs(x), Math.abs(y));
      set(cx + x, cy + y, distance !== 2 && distance !== 4);
    }
  }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(30 + x, 30 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  const format = (i: number) => Boolean(0x77c4 & (1 << i)); // Level L and mask 0.
  for (let i = 0; i < 6; i++) set(8, i, format(i));
  set(8, 7, format(6)); set(8, 8, format(7)); set(7, 8, format(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, format(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, format(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, format(i));
  set(8, size - 8, true);
  let index = 0;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (matrix[y]![x] !== undefined) continue;
        const bit = Boolean((code[index >>> 3] ?? 0) & (128 >>> (index & 7)));
        set(x, y, bit !== ((x + y) % 2 === 0));
        index++;
      }
    }
  }
  return matrix.map((row) => row.map(Boolean));
}

