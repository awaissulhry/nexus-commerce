/** Shared by the FNSKU label barcode and scan tests (not a test itself): the presets, a template, an item, the ZPL bars. */
export const PRESETS = [
  [50, 25], [62, 29], [70, 30], [101.6, 50.8], [101.6, 76.2], [100, 50], [100, 70],
] as const
const ROWS = [
  { id: '1', badgeText: 'MODEL', valueSource: 'productName', customValue: '', show: true },
  { id: '2', badgeText: 'COLOR', valueSource: 'color', customValue: '', show: true },
]
export const template = (w: number, h: number, dpi: 203 | 300, layout: 'two-column' | 'stacked', extra: Record<string, unknown> = {}) => ({
  labelSize: { widthMm: w, heightMm: h }, dpi, layout, showSizeBox: true, showListingTitle: true, showCondition: true, showLogo: false, rows: ROWS, ...extra,
})
export const item = (fnsku: string) => ({
  sku: 'GALE-JKT-BLK-L', fnsku, productName: 'GALE Touring Jacket', listingTitle: 'GALE Touring Jacket, Black, L', variationAttributes: { Color: 'Black', Size: 'L' },
})

/** The ZPL's bars: the filled ^GB boxes that share one y and height, the largest such group (40 for X001ABCDEF). */
export function zplBars(zpl: string): Array<[number, number]> {
  const boxes = [...zpl.matchAll(/\^FO(\d+),(\d+)\^GB(\d+),(\d+),(\d+),B,0\^FS/g)]
    .filter((m) => m[3] === m[5]).map((m) => ({ x: Number(m[1]), key: `${m[2]}/${m[4]}`, w: Number(m[3]) }))
  const groups = new Map<string, Array<[number, number]>>()
  for (const b of boxes) groups.set(b.key, [...(groups.get(b.key) ?? []), [b.x, b.w]])
  return [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? []
}
