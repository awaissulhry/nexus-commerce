import type { Letters, Style } from './design'

/**
 * What each style looks like in points (1/72 inch), the one table the PDF painter (apps/factory-api platform/documents/pdf.ts) and
 * the paper on the screen (apps/factory-web areas/admin/documents/looks) both read: sizes, frames, gaps and greys. A look never
 * holds these numbers. BEFORE is the geometry every paper had before there were looks, point for point. Pure.
 */

export interface Type {
  readonly size: number
  readonly bold?: boolean
  readonly upper?: boolean
  readonly muted?: boolean
  /** In the look's colour. */
  readonly mine?: boolean
  /** Room above it, inside its block. */
  readonly before?: number
}

export type Frame = 'NONE' | 'BOX' | 'BAR'

export interface PaperTheme {
  readonly text: string
  readonly muted: string
  readonly rule: string
  readonly shade: string
  readonly stripe: string
  /** Between things beside each other; under a row. */
  readonly gapCell: number
  readonly gapRow: number
  readonly company: { readonly heading: Type | null; readonly name: Type; readonly line: Type; readonly bigName: Type }
  readonly title: { readonly name: Type; readonly identity: Type; readonly boldValue: boolean; readonly colon: boolean }
  readonly party: { readonly frame: Frame; readonly heading: Type; readonly first: Type; readonly line: Type; readonly afterHeading: number }
  readonly facts: { readonly frame: 'CELLS' | 'BOX' | 'LINES'; readonly label: Type; readonly value: Type; readonly pad: number; readonly top: number; readonly bottom: number }
  readonly sheet: {
    readonly head: Type
    readonly headFill: 'SHADE' | 'MINE' | 'NONE'
    readonly cell: Type
    readonly main: Type
    readonly detail: Type
    readonly padX: number
    readonly padTop: number
    readonly padBottom: number
    readonly headPad: number
    readonly rule: number
    readonly gapAfter: number
  }
  readonly totals: { readonly width: number; readonly row: Type; readonly rowHeight: number; readonly big: Type; readonly bigHeight: number; readonly rule: 'UNDER' | 'OVER' }
  readonly pay: { readonly heading: Type; readonly first: Type; readonly line: Type; readonly ownBar: boolean }
  readonly note: Type
  readonly reason: Type
  readonly notice: { readonly text: Type; readonly pad: number; readonly line: number; readonly gap: number }
  readonly signature: Type
  readonly foot: { readonly legal: Type; readonly words: Type; readonly page: Type }
}

const NEW: PaperTheme = {
  text: '#111a26',
  muted: '#48505b',
  rule: '#9aa4b1',
  shade: '#eceff3',
  stripe: '#f5f7f9',
  gapCell: 16,
  gapRow: 11,
  company: { heading: null, name: { size: 11.2, bold: true }, line: { size: 7.5, muted: true, before: 0.5 }, bigName: { size: 19, bold: true } },
  title: { name: { size: 19, bold: true, mine: true }, identity: { size: 9.5, before: 1.5 }, boldValue: true, colon: false },
  party: { frame: 'NONE', heading: { size: 7, bold: true, muted: true }, first: { size: 9.6, bold: true }, line: { size: 9 }, afterHeading: 1 },
  facts: { frame: 'BOX', label: { size: 7, bold: true, muted: true }, value: { size: 9, bold: true }, pad: 7, top: 5, bottom: 5 },
  sheet: { head: { size: 7.7, bold: true }, headFill: 'SHADE', cell: { size: 8.6 }, main: { size: 8.6, bold: true }, detail: { size: 7.5, muted: true }, padX: 5.5, padTop: 5, padBottom: 4.5, headPad: 5, rule: 0.5, gapAfter: 11 },
  totals: { width: 200, row: { size: 9.2 }, rowHeight: 17, big: { size: 11.2, bold: true }, bigHeight: 21, rule: 'OVER' },
  pay: { heading: { size: 7, bold: true, muted: true }, first: { size: 9, bold: true }, line: { size: 9 }, ownBar: true },
  note: { size: 9 },
  reason: { size: 7.5, muted: true, before: 2 },
  notice: { text: { size: 7.7, bold: true }, pad: 6, line: 0.8, gap: 6 },
  signature: { size: 7.5, muted: true },
  foot: { legal: { size: 7, muted: true }, words: { size: 7, muted: true, before: 1 }, page: { size: 7, muted: true } },
}

export const THEMES: Readonly<Record<Style, PaperTheme>> = Object.freeze({
  CLEAR: NEW,
  BAND: { ...NEW, sheet: { ...NEW.sheet, headFill: 'MINE' } },
  LETTER: { ...NEW, title: { ...NEW.title, name: { size: 19, bold: true } }, facts: { ...NEW.facts, frame: 'LINES' }, sheet: { ...NEW.sheet, headFill: 'NONE' } },
  BEFORE: {
    text: '#111111',
    muted: '#555555',
    rule: '#9a9a9a',
    shade: '#ececec',
    stripe: '#f6f6f6',
    gapCell: 12,
    gapRow: 8,
    company: { heading: { size: 6.5, bold: true, upper: true, muted: true }, name: { size: 13, bold: true, before: 1 }, line: { size: 7.5, muted: true, before: 0.5 }, bigName: { size: 13, bold: true } },
    title: { name: { size: 14, bold: true }, identity: { size: 10, before: 2 }, boldValue: false, colon: true },
    party: { frame: 'BOX', heading: { size: 6.5, bold: true, upper: true, muted: true }, first: { size: 9, bold: true }, line: { size: 9 }, afterHeading: 2 },
    facts: { frame: 'CELLS', label: { size: 6.5, muted: true }, value: { size: 9, bold: true, before: 1 }, pad: 4, top: 3, bottom: 5 },
    sheet: { head: { size: 7.5, bold: true }, headFill: 'SHADE', cell: { size: 8.5 }, main: { size: 8.5 }, detail: { size: 7.5, muted: true }, padX: 3, padTop: 3, padBottom: 3, headPad: 3, rule: 0.4, gapAfter: 8 },
    totals: { width: 240, row: { size: 9 }, rowHeight: 15, big: { size: 9, bold: true }, bigHeight: 15, rule: 'UNDER' },
    pay: { heading: { size: 6.5, bold: true, muted: true }, first: { size: 8.5, bold: true, before: 1 }, line: { size: 8.5 }, ownBar: false },
    note: { size: 8.5 },
    reason: { size: 7.5, muted: true, before: 2 },
    notice: { text: { size: 8.5, bold: true }, pad: 5, line: 0.8, gap: 8 },
    signature: { size: 7.5, muted: true },
    foot: { legal: { size: 6.5, muted: true }, words: { size: 6.5, muted: true, before: 1 }, page: { size: 7.5, muted: true } },
  },
})

/** Millimetres in points. */
export const POINTS_PER_MM = 72 / 25.4
/** A4 in points. */
export const PAGE = Object.freeze({ width: 595.28, height: 841.89 })
/** A line's height as the embedded faces set it (ascent + descent + gap, per em), plus the point between lines: the screen's leading. */
export const LINE_EM: Readonly<Record<Letters, number>> = Object.freeze({ INTER: 1.2102, BOOK: 1.149 })
export const LINE_GAP = 1

// ── colour ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const channel = (hex: string, at: number): number => {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}
const luminance = (hex: string): number => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)

/** The contrast of two `#rrggbb` colours (WCAG 2: 1 to 21). */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** The colour as letters on white: itself, or the paper's dark ink when it would be too light to read. */
export const readableOnWhite = (colour: string, dark: string): string => (contrast(colour, '#ffffff') >= 3 ? colour : dark)

/** The letters on a ground of this colour: white, or the dark ink on a light one. */
export const inkOn = (colour: string, dark: string): string => (contrast(colour, '#ffffff') >= contrast(colour, dark) ? '#ffffff' : dark)
