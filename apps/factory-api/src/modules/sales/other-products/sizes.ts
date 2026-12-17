import type { Reader } from '../quotes/store'

/** s2-lines-tabs (session 2 PR 3, D3): what the one rule of a size in words reads (factory-domain sales/other-products sizeOnLine). */
export interface StyleSizes {
  readonly code: string
  readonly range: readonly string[]
  readonly scale: readonly string[]
  readonly baseSize: string | null
}
/** Each style's range, its scale's ACTIVE sizes in their order, and its base size (what sizeOnLine reads). */
export async function sizeFactsOf(db: Reader, styleIds: readonly string[]): Promise<Map<string, StyleSizes>> {
  const ids = [...new Set(styleIds)]
  if (ids.length === 0) return new Map()
  const styles = await db.style.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, sizes: true, baseSize: true, sizeScaleId: true } })
  const sizes = await db.size.findMany({ where: { scaleId: { in: [...new Set(styles.map((style) => style.sizeScaleId))] }, status: 'ACTIVE' }, select: { scaleId: true, code: true }, orderBy: [{ seq: 'asc' }, { code: 'asc' }] })
  return new Map(styles.map((style) => [style.id, { code: style.code, range: style.sizes, scale: sizes.filter((size) => size.scaleId === style.sizeScaleId).map((size) => size.code), baseSize: style.baseSize }]))
}
