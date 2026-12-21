// Pure TypeScript ISO/IEC 18004 Byte-mode QR Code matrix generator (Versions 1-10, EC Level L)

interface VersionSpec {
  version: number;
  size: number;
  totalDataBytes: number;
  ecBytesPerBlock: number;
  g1Blocks: number;
  g1DataBytes: number;
  g2Blocks: number;
  g2DataBytes: number;
  alignments: number[];
  versionBits?: number;
}

const VERSIONS: VersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 19, ecBytesPerBlock: 7, g1Blocks: 1, g1DataBytes: 19, g2Blocks: 0, g2DataBytes: 0, alignments: [] },
  { version: 2, size: 25, totalDataBytes: 34, ecBytesPerBlock: 10, g1Blocks: 1, g1DataBytes: 34, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 55, ecBytesPerBlock: 15, g1Blocks: 1, g1DataBytes: 55, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 80, ecBytesPerBlock: 20, g1Blocks: 1, g1DataBytes: 80, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 108, ecBytesPerBlock: 26, g1Blocks: 1, g1DataBytes: 108, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 136, ecBytesPerBlock: 18, g1Blocks: 2, g1DataBytes: 68, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 34] },
  { version: 7, size: 45, totalDataBytes: 156, ecBytesPerBlock: 20, g1Blocks: 2, g1DataBytes: 78, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 22, 38], versionBits: 0x07c94 },
  { version: 8, size: 49, totalDataBytes: 194, ecBytesPerBlock: 24, g1Blocks: 2, g1DataBytes: 97, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 24, 42], versionBits: 0x085bc },
  { version: 9, size: 53, totalDataBytes: 232, ecBytesPerBlock: 30, g1Blocks: 2, g1DataBytes: 116, g2Blocks: 0, g2DataBytes: 0, alignments: [6, 26, 46], versionBits: 0x09a99 },
  { version: 10, size: 57, totalDataBytes: 274, ecBytesPerBlock: 18, g1Blocks: 2, g1DataBytes: 68, g2Blocks: 2, g2DataBytes: 69, alignments: [6, 28, 50], versionBits: 0x0a4d3 },
];

const FORMAT_EC_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];

// GF(256) with primitive polynomial 0x11d
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    EXP[i] = EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a]! + LOG[b]!) % 255]!;
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: number[], ecLen: number): number[] {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Array<number>(data.length + ecLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i]!;

  for (let i = 0; i < data.length; i++) {
    const coeff = res[i]!;
    if (coeff !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j]! ^= gfMul(gen[j]!, coeff);
      }
    }
  }
  return res.slice(data.length);
}

function pushBits(bits: number[], val: number, len: number) {
  for (let i = len - 1; i >= 0; i--) {
    bits.push((val >> i) & 1);
  }
}

export function generateQrMatrix(text: string): boolean[][] {
  const utf8 = Array.from(new TextEncoder().encode(text));
  const spec = VERSIONS.find((v) => {
    const countBits = v.version <= 9 ? 8 : 16;
    const overheadBits = 4 + countBits;
    return overheadBits + utf8.length * 8 <= v.totalDataBytes * 8;
  });

  if (!spec) {
    throw new Error("QR payload exceeds supported URL length.");
  }

  // Build data bit stream (Byte mode 0100)
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, utf8.length, spec.version <= 9 ? 8 : 16);
  for (const b of utf8) pushBits(bits, b, 8);

  const maxBits = spec.totalDataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j]!;
    dataBytes.push(byte);
  }

  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (dataBytes.length < spec.totalDataBytes) {
    dataBytes.push(pads[padIdx % 2]!);
    padIdx += 1;
  }

  // Split into RS blocks & interleave
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;

  for (let b = 0; b < spec.g1Blocks; b++) {
    const slice = dataBytes.slice(offset, offset + spec.g1DataBytes);
    offset += spec.g1DataBytes;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, spec.ecBytesPerBlock));
  }
  for (let b = 0; b < spec.g2Blocks; b++) {
    const slice = dataBytes.slice(offset, offset + spec.g2DataBytes);
    offset += spec.g2DataBytes;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, spec.ecBytesPerBlock));
  }

  const interleaved: number[] = [];
  const maxDataLen = Math.max(spec.g1DataBytes, spec.g2DataBytes);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) interleaved.push(blk[i]!);
    }
  }
  for (let i = 0; i < spec.ecBytesPerBlock; i++) {
    for (const blk of ecBlocks) {
      if (i < blk.length) interleaved.push(blk[i]!);
    }
  }

  const finalBits: number[] = [];
  for (const byte of interleaved) pushBits(finalBits, byte, 8);
  while (finalBits.length < (spec.version >= 2 && spec.version <= 6 ? 7 : 0) + interleaved.length * 8) {
    finalBits.push(0);
  }

  // Construct matrix
  const n = spec.size;
  const modules: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const reserved: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  const setModule = (r: number, c: number, dark: boolean, lock = true) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    modules[r]![c] = dark;
    if (lock) reserved[r]![c] = true;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setModule(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0;
    setModule(6, i, dark);
    setModule(i, 6, dark);
  }

  // Alignment patterns
  for (const rCenter of spec.alignments) {
    for (const cCenter of spec.alignments) {
      if (reserved[rCenter]?.[cCenter]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(rCenter + dr, cCenter + dc, dark);
        }
      }
    }
  }

  // Dark module & reserve format areas
  setModule(n - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8]![i]) reserved[8]![i] = true;
    if (!reserved[i]![8]) reserved[i]![8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8]![n - 1 - i] = true;
    reserved[n - 1 - i]![8] = true;
  }

  // Version info blocks (V >= 7)
  if (spec.versionBits !== undefined) {
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((spec.versionBits >> i) & 1);
      const r = Math.floor(i / 3);
      const c = n - 11 + (i % 3);
      setModule(r, c, bit);
      setModule(c, r, bit);
    }
  }

  // Place data bits in zigzag
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol -= 1;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = rightCol - dx;
        if (!reserved[r]![c]) {
          const bit = bitIdx < finalBits.length ? Boolean(finalBits[bitIdx]) : false;
          modules[r]![c] = bit;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate mask 0..7
  let bestMask = 0;
  let bestPenalty = Infinity;

  const isMasked = (mask: number, r: number, c: number) => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };

  for (let mask = 0; mask < 8; mask++) {
    let darkCount = 0;
    const candidate = modules.map((row, r) =>
      row.map((val, c) => {
        const next = reserved[r]![c] ? val : val !== isMasked(mask, r, c);
        if (next) darkCount += 1;
        return next;
      })
    );

    let penalty = 0;
    // Rule 1 & Balance quick score
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (candidate[r]![c] === candidate[r]![c - 1]) run += 1;
        else {
          if (run >= 5) penalty += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) penalty += 3 + (run - 5);
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (candidate[r]![c] === candidate[r - 1]![c]) run += 1;
        else {
          if (run >= 5) penalty += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) penalty += 3 + (run - 5);
    }
    const darkRatio = (darkCount * 100) / (n * n);
    penalty += Math.floor(Math.abs(darkRatio - 50) / 5) * 10;

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
  }

  // Apply winning mask + format info
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!reserved[r]![c] && isMasked(bestMask, r, c)) {
        modules[r]![c] = !modules[r]![c];
      }
    }
  }

  const fmt = FORMAT_EC_L[bestMask]!;
  for (let i = 0; i < 15; i++) {
    const bit = Boolean((fmt >> i) & 1);
    if (i < 6) modules[8]![i] = bit;
    else if (i < 8) modules[8]![i + 1] = bit;
    else modules[8]![n - 15 + i] = bit;

    if (i < 8) modules[n - 1 - i]![8] = bit;
    else if (i < 9) modules[7]![8] = bit;
    else modules[14 - i]![8] = bit;
  }

  return modules;
}
