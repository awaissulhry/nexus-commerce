/**
 * Stock › Locations › Bins — the labels of bins, as pure functions (BinLabels.tsx prints them). On a label: the code of the bin in big
 * letters, its warehouse and zone, and the code as a Code 128 barcode, the kind a hand scanner reads. The scanner types the code of the
 * bin, as a person does.
 *
 *   BIN_LABEL_SIZES       a roll (one label for each page of the printer) or an A4 sheet of 24
 *   binLabel(bin, size)   the label as the design system draws it (`LabelPreview`), in millimetres
 *   barsWarning(bin…)     why a scanner may not read it: a sign that Code 128 has not, or bars that are too thin on this label
 *   labelPages(labels…)   the pages: one label each on a roll, 24 on a sheet
 */
import type { LabelLayout, LabelTextSize } from '@/design-system/components/LabelPreview'
import { CODE128_QUIET_MODULES, MIN_MODULE_MM, encodeCode128 } from '@nexus/shared/barcode'

export interface BinToLabel { id: string; code: string; zone?: string | null; name?: string | null; warehouse: string }

export interface BinLabelSize { id: string; words: string; widthMm: number; heightMm: number; paddingMm: number; barsMm: number; /** Labels beside and under each other on one sheet; none = a roll. */ sheet?: { columns: number; rows: number } }
export const BIN_LABEL_SIZES: readonly BinLabelSize[] = [
  { id: '62x29', words: 'Roll, 62 × 29 mm', widthMm: 62, heightMm: 29, paddingMm: 2, barsMm: 11 },
  { id: '100x50', words: 'Roll, 100 × 50 mm', widthMm: 100, heightMm: 50, paddingMm: 4, barsMm: 20 },
  { id: 'a4', words: 'A4 sheet, 24 labels of 70 × 37 mm', widthMm: 70, heightMm: 37, paddingMm: 5, barsMm: 12, sheet: { columns: 3, rows: 8 } },
]
export const binLabelSize = (id: string | null | undefined): BinLabelSize => BIN_LABEL_SIZES.find((s) => s.id === id) ?? BIN_LABEL_SIZES[0]!

/** The most labels of one bin in one print. */
export const MOST_COPIES = 50

/** The biggest letters in which the code still stands in one line: a bold letter is about 0.62 of its height wide. */
export function codeLetters(code: string, room: number): LabelTextSize {
  const fits = (mm: number) => code.length * mm * 0.62 <= room
  return fits(6) ? 'xl' : fits(4.2) ? 'lg' : fits(3) ? 'md' : 'sm'
}

/** "IT-MAIN · Zone A · Jackets": the name only when it says more than the code. */
export const binPlace = (b: BinToLabel): string => [b.warehouse, b.zone?.trim() ? `Zone ${b.zone.trim()}` : null, b.name?.trim() && b.name.trim() !== b.code ? b.name.trim() : null].filter(Boolean).join(' · ')

export function binLabel(b: BinToLabel, size: BinLabelSize): LabelLayout {
  return {
    name: `Label of bin ${b.code}`, widthMm: size.widthMm, heightMm: size.heightMm, paddingMm: size.paddingMm,
    blocks: [
      { kind: 'title', text: b.code, size: codeLetters(b.code, size.widthMm - 2 * size.paddingMm) },
      { kind: 'text', text: binPlace(b), size: size.id === '100x50' ? 'md' : 'sm' },
      { kind: 'fill' },
      { kind: 'barcode', value: b.code, heightMm: size.barsMm, showText: false },
    ],
  }
}

/** Why the bars of these bins may not be read; null = they are fine. */
export function barsWarning(bins: readonly BinToLabel[], size: BinLabelSize): string | null {
  const some = (list: readonly BinToLabel[]) => `${list.slice(0, 3).map((b) => b.code).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`
  const none = bins.filter((b) => !encodeCode128(b.code))
  if (none.length) return `${some(none)}: a sign in the code cannot stand in a barcode. Only plain letters, digits and signs can. The label prints without bars.`
  const thin = bins.filter((b) => (size.widthMm - 2 * size.paddingMm) / (encodeCode128(b.code)!.modules + 2 * CODE128_QUIET_MODULES) < MIN_MODULE_MM)
  return thin.length ? `${some(thin)}: the code is long, so its bars are thin on this label. Try one with your scanner first, or take a wider label.` : null
}

/** Every label in order (bin after bin, its copies together), page by page. */
export function labelPages(bins: readonly BinToLabel[], copies: number, size: BinLabelSize): Array<Array<{ key: string; bin: BinToLabel }>> {
  const n = Math.max(1, Math.min(MOST_COPIES, Math.trunc(copies) || 1))
  const labels = bins.flatMap((bin) => Array.from({ length: n }, (_, i) => ({ key: `${bin.id}:${i}`, bin })))
  const each = size.sheet ? size.sheet.columns * size.sheet.rows : 1
  return Array.from({ length: Math.ceil(labels.length / each) }, (_, i) => labels.slice(i * each, (i + 1) * each))
}
