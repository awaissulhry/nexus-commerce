/**
 * The product sheet's title, text and bullets against the ones the old Amazon flat file keeps in its own saved copy
 * (`ChannelListing.flatFileSnapshot`).
 *
 * The old page showed and sent its own copy, whatever a person had written in the sheet since. Now each copy remembers which
 * text the sheet had when it was saved (`SHEET_MARKS`, one mark per text). When the sheet's mark is another one now, the
 * sheet's text is the newer one: it is shown instead of the copy, and an open page that still holds the old text may neither
 * save nor send that row.
 *
 * What the flat file itself writes into the listing (`title`, `description`, `bulletPointsOverride`, no longer following) is
 * no text of the sheet: its mark is `own`, and `own` never wins over the copy it was saved with.
 */
import { flatFilePriceProblems } from '../pricing/flat-file-prices.js'
import prisma from '../../db.js'
import { contentHash } from '../pim/content-locale.js'
import { contentListing } from '../pim/content-read.js'
import { resolveContent, translationMissing, type ContentProduct } from '../pim/content-resolver.js'
import { marketLanguages } from '../pim/market-languages.js'

const TEXTS = { title: 'title', description: 'text', bulletPoints: 'bullets' } as const
type Text = keyof typeof TEXTS
export type SheetMarks = Record<Text, string>
export interface SheetText { mark: string; value: string | string[] | null }
export type SheetTexts = Record<Text, SheetText>
/** Where the marks travel: on a row of the grid and in its saved copy. `_…` keys never reach Amazon's feed or a column. */
export const SHEET_MARKS = '_sheetTexts'
const OWN = 'own', NONE = 'none'
const FIELDS = Object.keys(TEXTS) as Text[]

type Row = Record<string, any>
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value : value == null ? [] : [value]).map((v) => String(v).trim()).filter(Boolean)
const textOf = (value: unknown): string => String(value ?? '').trim()
/** The row's own words for one text. */
const rowText = (row: Row, field: Text): string | string[] => field === 'title' ? textOf(row.item_name) : field === 'description' ? textOf(row.product_description)
  : [...new Set([textOf(row.bullet_point_1) || textOf(row.bullet_point), ...[2, 3, 4, 5].map((i) => textOf(row[`bullet_point_${i}`]))])].filter(Boolean)
/** The page holds five bullets: a sixth in the sheet is no difference the page could show. */
const comparable = (value: string | string[] | null): string => JSON.stringify(Array.isArray(value) ? value.slice(0, 5) : value ?? '')

/** What the sheet shows for the Amazon listing of each product in this market, in the market's language. */
export async function amazonSheetTexts(productIds: readonly string[], marketplace: string, db: Pick<typeof prisma, 'product'> = prisma): Promise<Map<string, SheetTexts>> {
  const out = new Map<string, SheetTexts>()
  if (productIds.length === 0) return out
  const market = marketplace.toUpperCase()
  // A market without a configured language has no sheet text to compare with; any other failure is the caller's to handle.
  const languages = await marketLanguages('AMAZON', market).catch((error: { code?: string }) => { if (error?.code === 'market_languages_unconfigured') return [] as string[]; throw error })
  if (languages.length === 0) return out
  const own = { workspaceId: true, id: true, parentId: true, name: true, description: true, bulletPoints: true, keywords: true, translations: true } as const
  const products = await db.product.findMany({
    where: { id: { in: [...new Set(productIds)] } },
    select: { ...own, parent: { select: own }, channelListings: { where: { channel: 'AMAZON', marketplace: market }, include: { translations: true } } },
  })
  for (const product of products) {
    const row = product.channelListings[0]
    if (!row || product.channelListings.length > 1) continue
    const coordinate = { channel: 'AMAZON', market, ...(row.channelConnectionId ? { accountId: row.channelConnectionId } : {}), ...(row.aliasKey ? { aliasId: row.aliasKey } : {}) }
    const listing = contentListing(product, row, coordinate, languages)
    out.set(product.id, Object.fromEntries(FIELDS.map((field): [Text, SheetText] => {
      const found = resolveContent({ product: product as unknown as ContentProduct, parent: product.parent as unknown as ContentProduct | null, listing, field, address: { requested: languages[0], coordinate } })
      const value = field === 'bulletPoints' ? listOf(found.value) : textOf(found.value) || null
      if (translationMissing(found, languages[0]) || value === null || value.length === 0) return [field, { mark: NONE, value: null }]
      // A pin of the sheet carries its translation facts; a pin without them is the listing's old column.
      const legacy = found.tier === 'pin' && !found.translation
      return [field, { mark: legacy && !found.follows ? OWN : `${found.tier === 'pin' && !legacy ? 'p' : 's'}:${contentHash(value)}`, value }]
    })) as SheetTexts)
  }
  return out
}

export const marksOf = (texts: SheetTexts): SheetMarks => Object.fromEntries(FIELDS.map((f) => [f, texts[f].mark])) as SheetMarks
const marksIn = (value: unknown): Partial<SheetMarks> | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<SheetMarks> : null)

/** The texts of the sheet that are newer than the words of `row`, judged by the marks the row was made with. */
export function newerSheetTexts(row: Row, texts: SheetTexts | undefined, knownMarks: unknown): Text[] {
  if (!texts) return []
  const known = marksIn(knownMarks)
  return FIELDS.filter((field) => {
    const { mark, value } = texts[field]
    if (mark === OWN || mark === NONE || known?.[field] === mark) return false
    const held = rowText(row, field)
    // A copy from before the marks existed: an empty cell is no old text (it sends nothing).
    if (!known && held.length === 0) return false
    return comparable(value) !== comparable(held)
  })
}

/** The cells of the sheet's texts, to put over a row. */
export function sheetTextCells(texts: SheetTexts, fields: readonly Text[]): Record<string, string> {
  const cells: Record<string, string> = {}
  for (const field of fields) {
    const { value } = texts[field]
    if (field === 'title') cells.item_name = String(value ?? '')
    else if (field === 'description') cells.product_description = String(value ?? '')
    else { cells.bullet_point = ''; for (let i = 1; i <= 5; i++) cells[`bullet_point_${i}`] = (value as string[] | null)?.[i - 1] ?? '' }
  }
  return cells
}

export interface StaleTextRow { sku: string; error: string }
/**
 * The rows an open page may not save or send, because the product sheet has a newer text than the page knows. A row without
 * marks (a page opened before this rule, a file) is judged by its words. A new product has no listing and no newer text.
 */
export async function rowsWithOldTexts(rows: readonly Row[], marketplace: string): Promise<StaleTextRow[]> {
  const skus = [...new Set(rows.map((r) => textOf(r.item_sku)).filter(Boolean))]
  const products = await prisma.product.findMany({ where: { sku: { in: skus }, deletedAt: null }, select: { id: true, sku: true } })
  const idOf = new Map(products.map((p) => [p.sku, p.id]))
  const texts = await amazonSheetTexts(products.map((p) => p.id), marketplace)
  return rows.flatMap((row) => {
    if (textOf(row.record_action).toLowerCase() === 'delete') return []
    const sku = textOf(row.item_sku)
    const newer = newerSheetTexts(row, texts.get(idOf.get(sku) ?? ''), row[SHEET_MARKS])
    if (newer.length === 0) return []
    return [{ sku, error: `The product sheet has a newer ${newer.map((f) => TEXTS[f]).join(', ')} for ${sku} than this page. This row was left out. Reload the page to get the new text, or change the text in the product sheet.` }]
  })
}

/**
 * Which rows of the old flat file may go to Amazon: not one whose offer is closed in that market (the feed would open it
 * again), not one with an older text than the product sheet's, and not one with a price under the floor. Every other row is held with its reason. It throws when it
 * cannot read: "not known" is not "open", so the caller sends nothing then.
 */
export async function rowsToSend<T extends Row>(rows: readonly T[], marketplace: string): Promise<{ sendable: T[]; held: StaleTextRow[] }> {
  const market = marketplace.toUpperCase()
  const skus = [...new Set(rows.map((r) => textOf(r.item_sku)).filter(Boolean))]
  const closedRows = skus.length === 0 ? [] : await prisma.channelListing.findMany({
    where: { channel: 'AMAZON', marketplace: { equals: market, mode: 'insensitive' }, offerClosedAt: { not: null }, product: { sku: { in: skus } } },
    select: { product: { select: { sku: true } } },
  })
  const closed = new Set(closedRows.map((r) => r.product.sku))
  const held: StaleTextRow[] = [...closed].map((sku) => ({ sku, error: `${sku} is closed on Amazon ${market}. It was not sent. Use "Reopen offer" in Sync Control first.` }))
  const open = rows.filter((r) => !closed.has(textOf(r.item_sku)))
  const old = await rowsWithOldTexts(open, market)
  const oldSkus = new Set(old.map((r) => r.sku))
  const current = open.filter((r) => !oldSkus.has(textOf(r.item_sku)))
  const wrongPrices = await flatFilePriceProblems('AMAZON', market, current.map(typedPriceOf))
  const wrong = new Set(wrongPrices.map((r) => r.sku))
  return { sendable: current.filter((r) => !wrong.has(textOf(r.item_sku))), held: [...held, ...old, ...wrongPrices] }
}

/** The price cell of a row, in either of its two names. */
export const typedPriceOf = (row: Row) => ({ sku: textOf(row.item_sku), price: row.purchasable_offer__our_price ?? row.standard_price, sale: { price: row.purchasable_offer__sale_price, start: row.purchasable_offer__sale_from_date, end: row.purchasable_offer__sale_end_date } })
