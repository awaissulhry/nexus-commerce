/**
 * The ONE Code 128 encoder and the dot-grid fit (FNSKU labels plan §3). The golden module strings below were decoded back
 * to their text by ZXing's Code128Reader (`@zxing/library`, which also checks the check symbol) when they were written;
 * here a decoder of our own reads every pattern back, so a change of the table or the switching shows at once.
 */
import { describe, expect, it } from 'vitest'

import {
  CODE128_CODE_B, CODE128_CODE_C, CODE128_PATTERNS, CODE128_QUIET_MODULES, CODE128_START_B, CODE128_START_C, Code128Error,
  barcodeSlot, code128ModuleString, dpiOf, encodeCode128, encodeCode128Strict, fitBarcode, layoutFor, layoutOf, placeBarcode,
} from './index.js'

const GOLDEN: ReadonlyArray<{ value: string; symbols: number[]; modules: string }> = [
  {
    value: 'X001ABCDEF',
    symbols: [104, 56, 16, 16, 17, 33, 34, 35, 36, 37, 38, 69, 106],
    modules: '1101001000011100010110100111011001001110110010011100110101000110001000101100010001000110101100010001000110100010001100010101100100001100011101011',
  },
  {
    value: 'X00ABC1234',
    symbols: [104, 56, 16, 16, 33, 34, 35, 99, 12, 34, 96, 106],
    modules: '11010010000111000101101001110110010011101100101000110001000101100010001000110101110111101011001110010001011000101111000101100011101011',
  },
  {
    value: 'B07XYZ1234',
    symbols: [104, 34, 16, 23, 56, 57, 58, 99, 12, 34, 28, 106],
    modules: '11010010000100010110001001110110011101101110111000101101110110100011101100010101110111101011001110010001011000111001101001100011101011',
  },
]

/** Modules (1 bar, 0 space) back to text: run lengths → symbols by the table → text through the set switches. */
function decodeModules(modules: string): string {
  const runs: number[] = []
  for (let i = 0; i < modules.length;) {
    let j = i
    while (j < modules.length && modules[j] === modules[i]) j++
    runs.push(j - i)
    i = j
  }
  const table = new Map(CODE128_PATTERNS.map((p, i) => [p, i]))
  const symbols: number[] = []
  for (let i = 0; i < runs.length;) {
    const take = runs.length - i === 7 ? 7 : 6
    const s = table.get(runs.slice(i, i + take).join(''))
    if (s == null) throw new Error(`no symbol at run ${i}`)
    symbols.push(s)
    i += take
  }
  const check = symbols.slice(0, -2).reduce((sum, v, i) => sum + v * Math.max(1, i), 0) % 103
  if (check !== symbols[symbols.length - 2]) throw new Error('bad check symbol')
  let set = symbols[0] === CODE128_START_C ? 'C' : symbols[0] === CODE128_START_B ? 'B' : null
  if (!set) throw new Error('no start B/C')
  let text = ''
  for (const s of symbols.slice(1, -2)) {
    if (set === 'B' && s === CODE128_CODE_C) set = 'C'
    else if (set === 'C' && s === CODE128_CODE_B) set = 'B'
    else text += set === 'C' ? String(s).padStart(2, '0') : String.fromCharCode(s + 32)
  }
  return text
}

/** The fewest symbols any B/C encoding needs (a search over every choice): what "automatic B/C" must match. */
function fewestSymbols(value: string): number {
  const memo = new Map<string, number>()
  const isD = (i: number) => i < value.length && value[i] >= '0' && value[i] <= '9'
  // In a set, either encode (B: one character; C: a digit pair) or switch and then encode in the other set at once.
  const go = (i: number, set: 'B' | 'C'): number => {
    if (i === value.length) return 0
    const key = `${i}${set}`
    const hit = memo.get(key)
    if (hit !== undefined) return hit
    const pair = isD(i) && isD(i + 1)
    const inB = 1 + go(i + 1, 'B')
    const inC = pair ? 1 + go(i + 2, 'C') : Infinity
    const best = set === 'B' ? Math.min(inB, 1 + inC) : Math.min(inC, 1 + inB)
    memo.set(key, best)
    return best
  }
  // + start; the check and stop are the same for every choice.
  return 1 + Math.min(go(0, 'B'), go(0, 'C'))
}

/** A seeded random FNSKU-like value: X00 and 7 letters or digits, or a B0 ASIN, or any printable mix. */
function randomValues(n: number): string[] {
  let seed = 20261211
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  const pick = (chars: string, len: number) => Array.from({ length: len }, () => chars[Math.floor(rnd() * chars.length)]).join('')
  const AN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  return Array.from({ length: n }, (_, i) =>
    i % 5 === 0 ? `B0${pick(AN, 8)}` : i % 7 === 0 ? pick('0123456789', 1 + Math.floor(rnd() * 14)) : i % 11 === 0 ? pick(' !#$%&()*+-./0123456789:;<=>?@AZaz~', 12) : `X00${pick(AN, 7)}`)
}

describe('the one Code 128 encoder', () => {
  it.each(GOLDEN)('$value: the golden symbols and modules (ZXing-decoded)', ({ value, symbols, modules }) => {
    const enc = encodeCode128(value)!
    expect(enc.symbols).toEqual(symbols)
    expect(code128ModuleString(enc)).toBe(modules)
    expect(decodeModules(modules)).toBe(value)
  })

  it('500 random FNSKUs (and ASINs, digit runs, punctuation) read back to their text', () => {
    for (const v of randomValues(500)) expect(decodeModules(code128ModuleString(encodeCode128(v)!)), v).toBe(v)
  })

  it('automatic B/C is never longer than the shortest choice', () => {
    for (const v of [...randomValues(500), '12', '123', '1234', '12345', 'A1234', 'A12345B', 'AB123456CD', '1A', '0000', 'X0000000001']) {
      expect(encodeCode128(v)!.symbols.length - 2, v).toBe(fewestSymbols(v))
    }
  })

  it('a character it cannot carry is an error that names it, never a "?" barcode', () => {
    expect(encodeCode128('X00€ABC123')).toBeNull()
    expect(() => encodeCode128Strict('X00€ABC123')).toThrow(Code128Error)
    expect(() => encodeCode128Strict('X00€ABC123')).toThrow(/“€”/)
    expect(() => encodeCode128Strict('')).toThrow(/empty/)
  })
})

describe('the fit on the printer dot grid', () => {
  it('the largest whole number of dots per module whose symbol and quiet zones fit; centred, never wider', () => {
    // X001ABCDEF: 145 modules + 20 quiet = 165. A 46 mm slot at 203 dpi is 367 dots → 2 dots (330), 0.25 mm.
    const f = fitBarcode({ slotMm: 46, modules: 145, dpi: 203 })
    expect(f).toMatchObject({ slotDots: 367, dotsPerModule: 2, symbolDots: 330, fits: true, warn: false })
    expect(f.moduleMm).toBeCloseTo(0.2502, 4)
    // The same slot at 300 dpi: 543 dots → 3 dots (495), 0.254 mm.
    expect(fitBarcode({ slotMm: 46, modules: 145, dpi: 300 })).toMatchObject({ dotsPerModule: 3, symbolDots: 495, fits: true, warn: false })
    // The old 50 × 25 right column (≈ 15 mm): 1 dot at 203 dpi does not even fit: held, never squeezed.
    expect(fitBarcode({ slotMm: 15, modules: 145, dpi: 203 })).toMatchObject({ dotsPerModule: 1, fits: false, warn: true })
    // A module under 0.25 mm warns at 300 dpi too (2 dots = 0.169 mm).
    expect(fitBarcode({ slotMm: 30, modules: 145, dpi: 300 })).toMatchObject({ dotsPerModule: 2, warn: true })
  })

  it('every bar edge is a whole dot; the symbol is centred in its slot and the quiet zones stay inside it', () => {
    const enc = encodeCode128('X001ABCDEF')!
    for (const dpi of [203, 300]) {
      for (const slotMm of [20, 33.3, 46, 61.7, 97.6]) {
        const p = placeBarcode({ encoding: enc, slotXmm: 2.13, slotMm, dpi })
        const n = p.dotsPerModule
        const slotStart = (2.13 * dpi) / 25.4
        const slotEnd = ((2.13 + slotMm) * dpi) / 25.4
        for (const [x, w] of p.bars) {
          expect(Number.isInteger(x) && Number.isInteger(w)).toBe(true)
          expect(w % n).toBe(0)
        }
        if (p.fits) {
          expect(p.startDot).toBeGreaterThanOrEqual(Math.floor(slotStart))
          expect(p.startDot + p.symbolDots).toBeLessThanOrEqual(Math.ceil(slotEnd))
          // the first bar after the quiet zone, the last bar ends one quiet zone before the symbol's end
          expect(p.bars[0][0]).toBe(p.startDot + CODE128_QUIET_MODULES * n)
          const [lx, lw] = p.bars[p.bars.length - 1]
          expect(lx + lw).toBe(p.startDot + p.symbolDots - CODE128_QUIET_MODULES * n)
        }
      }
    }
  })

  it('the slot: the right column for two columns (the 4 × 3 in look unchanged); the full width when stacked', () => {
    const fourByThree = barcodeSlot({ widthMm: 101.6, paddingMm: 2, columnSplitPct: 38, barcodeWidthPct: 100 })
    expect(fourByThree.widthMm).toBeCloseTo(101.6 * 0.38 - 4, 6)
    expect(fourByThree.xMm).toBeCloseTo(101.6 * 0.62 + 2, 6)
    // Above 100 % it grows into the left column, centred on the label.
    const wide = barcodeSlot({ widthMm: 101.6, paddingMm: 2, columnSplitPct: 38, barcodeWidthPct: 200 })
    expect(wide.xMm + wide.widthMm / 2).toBeCloseTo(101.6 / 2, 6)
    const stacked = barcodeSlot({ widthMm: 50, paddingMm: 2, barcodeWidthPct: 100, layout: 'stacked' })
    expect(stacked).toEqual({ xMm: 2, widthMm: 46 })
  })

  it('a template\'s dpi and layout: 203 and two columns unless it says otherwise; new templates under 75 mm start stacked', () => {
    expect([dpiOf(undefined), dpiOf(300), dpiOf('300'), dpiOf(600)]).toEqual([203, 300, 300, 203])
    expect([layoutOf(undefined), layoutOf('stacked'), layoutOf('x')]).toEqual(['two-column', 'stacked', 'two-column'])
    expect([layoutFor(50), layoutFor(62), layoutFor(70), layoutFor(100), layoutFor(101.6)]).toEqual(['stacked', 'stacked', 'stacked', 'two-column', 'two-column'])
  })
})

describe('the stacked label (plan D1)', () => {
  it('every part inside the label, top to bottom without overlap, for the small sizes and 4 × 3 in', async () => {
    const { stackedLayout } = await import('./index.js')
    for (const [w, h] of [[50, 25], [62, 29], [70, 30], [100, 50], [101.6, 76.2]]) {
      for (const hasTitle of [true, false]) {
        const L = stackedLayout({ widthMm: w, heightMm: h, rowCount: 3, hasTitle })
        const parts = [L.band, L.bars, L.fnsku, L.title, L.condition].filter((p): p is { y: number; h: number } => !!p)
        let end = 2 - 1e-9
        for (const p of parts) {
          expect(p.y, `${w}×${h}`).toBeGreaterThanOrEqual(end)
          end = p.y + p.h
        }
        expect(end, `${w}×${h}`).toBeLessThanOrEqual(h - 2 + 1e-9)
        expect(L.bars.h).toBeGreaterThanOrEqual(5)
      }
    }
    // No row fits on 50 × 25 at the default bar height: the band (rows and size box) is left out, never squeezed.
    expect(stackedLayout({ widthMm: 50, heightMm: 25, rowCount: 3, hasTitle: true }).band).toBeNull()
    expect(stackedLayout({ widthMm: 101.6, heightMm: 76.2, rowCount: 3, hasTitle: true }).band?.rows).toBe(3)
  })
})

describe('the one A4 sheet formula', () => {
  it('auto columns, rows, a column count that stretches the labels, the safe-column cap', async () => {
    const { sheetLayout, maxSafeCols } = await import('./index.js')
    // The board: 30 at 50 × 25, 27 at 62 × 29, 18 at 70 × 30.
    expect([sheetLayout(50, 25, {}).total, sheetLayout(62, 29, {}).total, sheetLayout(70, 30, {}).total]).toEqual([30, 27, 18])
    const two = sheetLayout(50, 25, { sheetCols: 2 })
    expect(two).toMatchObject({ cols: 2, rows: 10, total: 20 })
    expect(two.effectiveLabelW).toBeCloseTo((210 - 10 - 2) / 2, 6)
    // Stacked 50 mm labels: up to 4 columns keep 0.25 mm bars at 203 dpi; two columns of the 4 × 3 in look fewer.
    const stacked = maxSafeCols({ layout: 'stacked', dpi: 203 })
    expect(stacked).toBeGreaterThanOrEqual(4)
    expect(maxSafeCols({ layout: 'two-column', dpi: 203 })).toBeLessThan(stacked)
  })
})

describe('the A4 sheet formula keeps every label a width', () => {
  it('a column count that would leave no width comes down', async () => {
    const { sheetLayout } = await import('./index.js')
    const l = sheetLayout(50, 25, { sheetCols: 20, sheetGapMm: 10 })
    expect(l.effectiveLabelW).toBeGreaterThanOrEqual(5)
    expect(l.cols).toBeLessThan(20)
  })
})
