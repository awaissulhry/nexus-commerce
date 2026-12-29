import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Letters } from '@nexus/factory-domain/documents/look/design'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The fonts every factory PDF prints with: Inter, regular and bold, the design system's text font (the screens print
 * Inter too; owr-s3-7). Embedded (subset) in each PDF (B-W2b-GF2, gap G076), so Polish, Greek, Czech, Romanian, Turkish,
 * Cyrillic … print as written: the PDF standard fonts (Helvetica: WinAnsi text only) printed "?" for every character
 * outside WinAnsi. Until owr-s3-7 the PDFs printed Liberation Sans, a face with Arial's metrics: the Owner saw Arial.
 *
 * Inter 4.1 by Rasmus Andersson, the official static TTFs, whole (Latin, Latin Extended, Greek, Cyrillic; SIL Open Font
 * License 1.1, assets/fonts/LICENSE-Inter.txt). Inter is about 6 % wider and its lines 5 % taller than Arial's: every
 * layout measures its text with the font it prints (widthOfString, heightOfString), and a one-line box that cannot hold
 * its text condenses it (oneLine), never cuts it. The files sit in apps/factory-api/assets/fonts and are read once (pdfkit
 * embeds them through fontkit, its own dependency: no package is added). A character the fonts lack (CJK, emoji) still
 * prints "?", never an empty box.
 *
 * A company may pick the letters of its papers (factory-domain documents/look/design.ts LETTERS): Inter, or a book face, Liberation
 * Serif 2 (the metrics of Times; SIL Open Font License 1.1, assets/fonts/LICENSE-LiberationSerif.txt), which only a paper with that
 * look prints in: its files are read the first time one does.
 *
 *   useFonts(pdf)        registers the fonts on a pdfkit document under FONT.regular and FONT.bold
 *   printableText(text)  the text as the fonts print it: a line break becomes a space, a soft hyphen (invisible, and not
 *                        in Inter) is left out, a control character or a character the fonts lack becomes "?"
 */

/** The names the fonts are registered under (plain strings, as pdfkit's font names are). */
export const FONT: { readonly regular: string; readonly bold: string } = Object.freeze({ regular: 'Inter', bold: 'Inter-Bold' })

/** The faces a look may print in, by its letters. */
export const FACES: Readonly<Record<Letters, { readonly regular: string; readonly bold: string }>> = Object.freeze({ INTER: FONT, BOOK: Object.freeze({ regular: 'Book', bold: 'Book-Bold' }) })

const FILES = { regular: 'Inter-Regular.ttf', bold: 'Inter-Bold.ttf' } as const
const BOOK_FILES = { regular: 'LiberationSerif-Regular.ttf', bold: 'LiberationSerif-Bold.ttf' } as const

/** U+00AD: a place a word may break, invisible elsewhere; Inter has no glyph for it. */
const SOFT_HYPHEN = 0xad

/** apps/factory-api/assets/fonts, found from this file in src/ (dev, tests) or from its chunk in dist/ (the build). */
function fontsFolder(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = join(dir, 'assets', 'fonts')
    if (existsSync(join(candidate, FILES.regular))) return candidate
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  throw new Error('documents: the PDF fonts (assets/fonts/Inter-*.ttf) are not beside the API: the build ships the assets folder with dist.')
}

interface GlyphFont {
  hasGlyphForCodePoint(codePoint: number): boolean
}

interface Fonts {
  readonly regular: Buffer
  readonly bold: Buffer
  readonly covers: (codePoint: number) => boolean
}

const loaded = new Map<Letters, Fonts>()

function fonts(letters: Letters = 'INTER'): Fonts {
  const kept = loaded.get(letters)
  if (kept) return kept
  const folder = fontsFolder()
  const files = letters === 'BOOK' ? BOOK_FILES : FILES
  const regular = readFileSync(join(folder, files.regular))
  const bold = readFileSync(join(folder, files.bold))
  // fontkit as pdfkit itself loads it (pdfkit's dependency): which characters the fonts can print.
  const fromPdfkit = createRequire(createRequire(import.meta.url).resolve('pdfkit'))
  const fontkit = fromPdfkit('fontkit') as { create(buffer: Buffer): GlyphFont }
  const faces = [fontkit.create(regular), fontkit.create(bold)]
  const known = new Map<number, boolean>()
  const covers = (codePoint: number): boolean => {
    let answer = known.get(codePoint)
    if (answer === undefined) {
      answer = faces.every((face) => face.hasGlyphForCodePoint(codePoint))
      known.set(codePoint, answer)
    }
    return answer
  }
  const made = { regular, bold, covers }
  loaded.set(letters, made)
  return made
}

/** Registers the embedded fonts on a pdfkit document (FONT.regular, FONT.bold; the look's face too) and starts it in the regular one. */
export function useFonts(pdf: PDFKit.PDFDocument, letters: Letters = 'INTER'): void {
  const { regular, bold } = fonts()
  pdf.registerFont(FONT.regular, regular)
  pdf.registerFont(FONT.bold, bold)
  if (letters !== 'INTER') {
    const face = fonts(letters)
    pdf.registerFont(FACES[letters].regular, face.regular)
    pdf.registerFont(FACES[letters].bold, face.bold)
  }
  pdf.font(FACES[letters].regular)
}

/**
 * Text as the embedded fonts print it: a line break becomes a space; a soft hyphen is left out; a control character or one
 * the fonts lack, "?".
 */
export function printableText(text: string, letters: Letters = 'INTER'): string {
  const { covers } = fonts(letters)
  let out = ''
  // The one door of every page that is printed: a size is read as the shop writes it ("39-42"), also where a table handed over its code.
  for (const char of sizeShown(text, 'any')) {
    const code = char.codePointAt(0)!
    if (char === '\n') out += ' '
    else if (code === SOFT_HYPHEN) continue
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) out += '?'
    else out += covers(code) ? char : '?'
  }
  return out
}

/**
 * One line of text, never cut: drawn at (x, y) in the font and size set now, inside a box `width` points wide. Text wider
 * than the box is condensed to fit (horizontal scaling, as a label printer's condensed font), never wrapped onto what is
 * below and never cut off (pdfkit's `height` box drops what does not fit without a mark). For the fixed lines of labels
 * and forms, whose layout gives each line one row.
 */
export function oneLine(pdf: PDFKit.PDFDocument, text: string, x: number, y: number, width: number, align: 'left' | 'center' | 'right' = 'left', letters: Letters = 'INTER'): void {
  const value = printableText(text, letters)
  const natural = pdf.widthOfString(value)
  const scale = natural > width && natural > 0 ? (width / natural) * 100 : 100
  const shown = Math.min(natural, width)
  const offset = align === 'center' ? (width - shown) / 2 : align === 'right' ? width - shown : 0
  pdf.text(value, x + offset, y, { lineBreak: false, ...(scale < 100 ? { horizontalScaling: Math.floor(scale * 100) / 100 } : {}) })
}
