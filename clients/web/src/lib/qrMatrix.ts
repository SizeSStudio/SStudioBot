// Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1–14).
// Pure TypeScript so both React SVG rendering and Node unit tests can import it without DOM/canvas/network.

export type QrMatrix = {
  version: number
  size: number
  mask: number
  /** Row-major boolean grid of length `size * size` (true = dark module). */
  modules: boolean[]
}

type VersionSpec = {
  version: number
  totalCodewords: number
  ecPerBlock: number
  g1Blocks: number
  g1Data: number
  g2Blocks: number
  g2Data: number
  align: readonly number[]
}

// ISO/IEC 18004 Table 9 (Error Correction Level M) + Annex E alignment pattern centers for versions 1–14.
const SPECS: readonly VersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, align: [6, 28, 50] },
  { version: 11, totalCodewords: 404, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, align: [6, 30, 54] },
  { version: 12, totalCodewords: 466, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 32, 58] },
  { version: 13, totalCodewords: 532, ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38, align: [6, 34, 62] },
  { version: 14, totalCodewords: 581, ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41, align: [6, 26, 46, 66] },
]

// GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]!
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor)
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount)
  const rem = new Uint8Array(ecCount)
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!
    rem.copyWithin(0, 1)
    rem[ecCount - 1] = 0
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor)
      }
    }
  }
  return rem
}

function pickSpec(byteLen: number): VersionSpec {
  for (const s of SPECS) {
    const dataCap = s.g1Blocks * s.g1Data + s.g2Blocks * s.g2Data
    const countBits = s.version <= 9 ? 8 : 16
    const headerBits = 4 + countBits
    if (headerBits + byteLen * 8 <= dataCap * 8) return s
  }
  throw new Error(`QR payload too long (${byteLen} bytes, max 458 bytes at EC Level M v14)`)
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataCap = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }

  // Byte mode (0100) + character count + payload bytes
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i]!, 8)

  // Terminator (up to 4 zero bits) + zero-pad to byte boundary
  const maxBits = dataCap * 8
  const termLen = Math.min(4, maxBits - bits.length)
  for (let i = 0; i < termLen; i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(dataCap)
  const byteCount = bits.length / 8
  for (let i = 0; i < byteCount; i++) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j]!
    data[i] = b
  }
  // Alternating pad bytes 0xEC, 0x11
  for (let i = byteCount, k = 0; i < dataCap; i++, k++) {
    data[i] = k % 2 === 0 ? 0xec : 0x11
  }

  // Split into RS blocks & compute EC codewords
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (let b = 0; b < spec.g1Blocks; b++) {
    const slice = data.subarray(offset, offset + spec.g1Data)
    offset += spec.g1Data
    dataBlocks.push(slice)
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock))
  }
  for (let b = 0; b < spec.g2Blocks; b++) {
    const slice = data.subarray(offset, offset + spec.g2Data)
    offset += spec.g2Data
    dataBlocks.push(slice)
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock))
  }

  // Interleave data codewords, then EC codewords
  const out = new Uint8Array(spec.totalCodewords)
  let pos = 0
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data)
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out[pos++] = blk[i]!
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) out[pos++] = ec[i]!
  }
  return out
}

/** Format info bits for EC Level M (indicator 00) and mask 0..7 with BCH(15,5) + 0x5412 XOR mask. */
function formatBits(mask: number): number {
  const data = (0b00 << 3) | (mask & 0b111)
  let rem = data << 10
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

/** Version info bits for versions >= 7 with BCH(18,6). */
function versionBits(version: number): number {
  let rem = version << 12
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12)
  }
  return (version << 12) | rem
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0
    case 1: return r % 2 === 0
    case 2: return c % 3 === 0
    case 3: return (r + c) % 3 === 0
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    default: return false
  }
}

function penaltyScore(modules: boolean[], size: number): number {
  let score = 0
  const at = (r: number, c: number) => modules[r * size + c]!

  // Rule 1: runs of >= 5 same-colored modules in rows and columns
  for (let r = 0; r < size; r++) {
    let run = 1
    for (let c = 1; c < size; c++) {
      if (at(r, c) === at(r, c - 1)) {
        run++
        if (run === 5) score += 3
        else if (run > 5) score += 1
      } else {
        run = 1
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1
    for (let r = 1; r < size; r++) {
      if (at(r, c) === at(r - 1, c)) {
        run++
        if (run === 5) score += 3
        else if (run > 5) score += 1
      } else {
        run = 1
      }
    }
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = at(r, c)
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) score += 3
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const isPat = (arr: boolean[], i: number): boolean => {
    const a = arr[i]! && !arr[i + 1]! && arr[i + 2]! && arr[i + 3]! && arr[i + 4]! && !arr[i + 5]! && arr[i + 6]! &&
      !arr[i + 7]! && !arr[i + 8]! && !arr[i + 9]! && !arr[i + 10]!
    const b = !arr[i]! && !arr[i + 1]! && !arr[i + 2]! && !arr[i + 3]! && arr[i + 4]! && !arr[i + 5]! && arr[i + 6]! &&
      arr[i + 7]! && arr[i + 8]! && !arr[i + 9]! && arr[i + 10]!
    return a || b
  }
  const line = new Array<boolean>(size)
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) line[c] = at(r, c)
    for (let c = 0; c <= size - 11; c++) if (isPat(line, c)) score += 40
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) line[r] = at(r, c)
    for (let r = 0; r <= size - 11; r++) if (isPat(line, r)) score += 40
  }

  // Rule 4: dark module ratio balance
  let dark = 0
  for (let i = 0; i < modules.length; i++) if (modules[i]) dark++
  const k = Math.floor(Math.abs((dark * 100) / modules.length - 50) / 5)
  score += k * 10
  return score
}

/** Encode a UTF-8 string into an ISO/IEC 18004 QR Code matrix (EC Level M). */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  const spec = pickSpec(bytes.length)
  const size = 17 + spec.version * 4
  const codewords = buildCodewords(bytes, spec)

  const base = new Array<boolean>(size * size).fill(false)
  const isFunc = new Array<boolean>(size * size).fill(false)
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return
    base[r * size + c] = dark
    isFunc[r * size + c] = true
  }

  // 1. Finder patterns (7x7) + 1-module white separator
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr
        const c = left + dc
        if (r < 0 || r >= size || c < 0 || c >= size) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const border = dr === 0 || dr === 6 || dc === 0 || dc === 6
        const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
        setFunc(r, c, inOuter && (border || core))
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, size - 7)
  drawFinder(size - 7, 0)

  // 2. Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // 3. Alignment patterns (skipping overlaps with the three finders)
  for (const r of spec.align) {
    for (const c of spec.align) {
      const overlapsFinder =
        (r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)
      if (overlapsFinder) continue
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFunc(r + dr, c + dc, dist === 2 || dist === 0)
        }
      }
    }
  }

  // 4. Reserve format information modules + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false)
      setFunc(i, 8, false)
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false)
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false)
  setFunc(size - 8, 8, true) // Dark module

  // 5. Version information for versions >= 7
  if (spec.version >= 7) {
    const vBits = versionBits(spec.version)
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFunc(a, b, dark)
      setFunc(b, a, dark)
    }
  }

  // 6. Place data + EC bits in standard 2-column zigzag order
  const totalBits = codewords.length * 8
  let bitIdx = 0
  let upward = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc
        if (isFunc[r * size + c]) continue
        let dark = false
        if (bitIdx < totalBits) {
          const cw = codewords[bitIdx >>> 3]!
          dark = ((cw >>> (7 - (bitIdx & 7))) & 1) === 1
          bitIdx++
        }
        base[r * size + c] = dark
      }
    }
    upward = !upward
  }

  // 7. Evaluate all 8 mask patterns and choose the lowest penalty
  const writeFormat = (grid: boolean[], mask: number) => {
    const bits = formatBits(mask)
    // First copy around top-left finder
    for (let i = 0; i <= 5; i++) grid[i * size + 8] = ((bits >>> i) & 1) === 1
    grid[7 * size + 8] = ((bits >>> 6) & 1) === 1
    grid[8 * size + 8] = ((bits >>> 7) & 1) === 1
    grid[8 * size + 7] = ((bits >>> 8) & 1) === 1
    for (let i = 9; i < 15; i++) grid[8 * size + (14 - i)] = ((bits >>> i) & 1) === 1
    // Second copy split across bottom-left and top-right finders
    for (let i = 0; i < 8; i++) grid[8 * size + (size - 1 - i)] = ((bits >>> i) & 1) === 1
    for (let i = 8; i < 15; i++) grid[(size - 15 + i) * size + 8] = ((bits >>> i) & 1) === 1
  }

  let bestMask = 0
  let bestScore = Number.POSITIVE_INFINITY
  let bestModules = base

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.slice()
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r * size + c] && maskBit(mask, r, c)) {
          candidate[r * size + c] = !candidate[r * size + c]
        }
      }
    }
    writeFormat(candidate, mask)
    const score = penaltyScore(candidate, size)
    if (score < bestScore) {
      bestScore = score
      bestMask = mask
      bestModules = candidate
    }
  }

  return { version: spec.version, size, mask: bestMask, modules: bestModules }
}

/** Merge horizontal dark runs into a single compact SVG path string (quiet zone included). */
export function qrMatrixToPath(matrix: QrMatrix, quietZone = 4): string {
  const { size, modules } = matrix
  const parts: string[] = []
  for (let r = 0; r < size; r++) {
    let c = 0
    while (c < size) {
      if (!modules[r * size + c]) {
        c++
        continue
      }
      const start = c
      while (c < size && modules[r * size + c]) c++
      const len = c - start
      parts.push(`M${start + quietZone} ${r + quietZone}h${len}v1h-${len}z`)
    }
  }
  return parts.join('')
}
