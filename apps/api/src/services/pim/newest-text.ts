/**
 * Only the newest text and photos of a listing leave: the two locks of the price (`newest-price.ts`, `priceRowsReplacedBy`) for the
 * automatic text rows (25 December 2026).
 *
 * eBay, Etsy and WooCommerce get the text that the row was born with. A title that failed for a moment and waited for its retry
 * went out after the newer title, and buyers read the old one. Amazon reads the text again at the send, and Shopify takes texts only
 * through Publish: nothing is asked for them here.
 *
 * Field by field, because a row can carry one text only: a newer description says nothing about an older title.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { normalizeLanguage } from './content-language.js'
import { marketLanguages } from './market-languages.js'

export const TEXT_REPLACED_CODE = 'TEXT_REPLACED'
export const REPLACED_TEXT_MESSAGE = 'Replaced by a newer text or photo change for this listing'

const SENDS_ITS_OWN_TEXT = ['EBAY', 'ETSY', 'WOOCOMMERCE'] as const
const TEXT_ROWS = ['CONTENT_UPDATE', 'FULL_SYNC']
const TEXTS = ['title', 'description', 'bulletPoints', 'keywords', 'images'] as const
/** What a text row can carry beside its texts: it still has to go for these. */
const MORE = ['price', 'quantity', 'mappingAspects', 'categoryAttributes', 'fields']

type Payload = Record<string, unknown>
interface TextRow { id: string; syncType: string; targetChannel: string | null; channelListingId: string | null; createdAt: Date; payload: unknown }
const SELECT = { id: true, syncType: true, targetChannel: true, channelListingId: true, createdAt: true, payload: true } as const

const payloadOf = (row: Pick<TextRow, 'payload'>) => (row.payload ?? {}) as Payload
const filled = (value: unknown) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)
/** Does this row speak for the field? The shared text and the auto publish write "empty" on purpose; for another row null means "not in here". */
const speaksFor = (row: TextRow, field: string) => filled(payloadOf(row)[field])
  || (payloadOf(row)[field] !== undefined && (row.syncType === 'CONTENT_UPDATE' || payloadOf(row).source === 'CONTENT_AUTO_PUBLISH'))
const isTextRow = (row: TextRow) => TEXT_ROWS.includes(row.syncType) && !!row.channelListingId && !!row.createdAt
  && (SENDS_ITS_OWN_TEXT as readonly string[]).includes(String(row.targetChannel)) && TEXTS.some((field) => speaksFor(row, field))

const namedLanguage = (row: TextRow): string | null => {
  const named = payloadOf(row).language ?? payloadOf(row).locale
  return typeof named === 'string' && named ? normalizeLanguage(named) : null
}
/** A row that names no language carries the listing's own text: the first language of its market. The other row names the market. */
async function sameLanguage(a: TextRow, b: TextRow): Promise<boolean> {
  const one = namedLanguage(a), two = namedLanguage(b)
  if (one === two) return true
  if (one && two) return false
  const market = payloadOf(one ? a : b).marketplace
  if (typeof market !== 'string') return false
  const first = await marketLanguages(String(a.targetChannel), market).then((all) => all[0], () => null)
  return first === (one ?? two)
}

/** The texts of `row` that a younger one of the same listing and language carries too. */
async function overtakenTexts(row: TextRow, others: readonly TextRow[]): Promise<Set<string>> {
  const gone = new Set<string>()
  for (const younger of others) {
    if (younger.channelListingId !== row.channelListingId || younger.createdAt <= row.createdAt) continue
    const same = TEXTS.filter((field) => !gone.has(field) && speaksFor(row, field) && speaksFor(younger, field))
    if (same.length && await sameLanguage(row, younger)) for (const field of same) gone.add(field)
  }
  return gone
}
const nothingLeft = (row: TextRow, gone: ReadonlySet<string>) =>
  !TEXTS.some((field) => speaksFor(row, field) && !gone.has(field)) && !MORE.some((key) => filled(payloadOf(row)[key]))

/** Rows that say what Nexus holds now. A row that a person cancelled counts; one that a newer text took away does not, that newer one does. */
const speaking = (listingIds: string[], cancelledToo = true): Prisma.OutboundSyncQueueWhereInput => ({
  channelListingId: { in: listingIds }, syncType: { in: TEXT_ROWS }, targetChannel: { in: [...SENDS_ITS_OWN_TEXT] },
  ...(cancelledToo ? { OR: [{ syncStatus: { not: 'CANCELLED' } }, { errorMessage: null }, { errorMessage: { not: REPLACED_TEXT_MESSAGE } }] } : { syncStatus: { not: 'CANCELLED' } }),
})

/**
 * Publish makes no row: what it sent stands in the journal of the family's main listing (`studio-publication-records.ts`). An eBay Inventory
 * listing takes texts from both, so a row that waited brought the old text back after a press (27 December 2026). The presses after these
 * rows, as rows of the same listing. One eBay item has one title and one description; photos count for the listing that they were sent for.
 */
async function publishedAfter(rows: readonly TextRow[]): Promise<TextRow[]> {
  const asked = rows.filter((row) => row.targetChannel === 'EBAY')
  if (asked.length === 0) return []
  const listings = await prisma.channelListing.findMany({ where: { id: { in: [...new Set(asked.map((row) => row.channelListingId!))] } },
    select: { id: true, channelConnectionId: true, externalListingId: true, channelSku: true, liveChannelSku: true, product: { select: { sku: true } } } })
  const items = [...new Set(listings.map((l) => l.externalListingId).filter((id): id is string => !!id))]
  const members = items.length === 0 ? [] : await prisma.channelListing.findMany({ where: { channel: 'EBAY', externalListingId: { in: items } }, select: { id: true, channelConnectionId: true, externalListingId: true } })
  const presses = await prisma.channelListingSnapshot.findMany({ where: { channelListingId: { in: [...new Set([...listings, ...members].map((l) => l.id))] }, reason: 'publish',
    // A press that eBay refused changed nothing there. One without a clear answer may have.
    outcome: { not: 'FAILED' }, createdAt: { gt: new Date(Math.min(...asked.map((row) => row.createdAt.getTime()))) } }, select: { id: true, channelListingId: true, createdAt: true, payload: true } })
  return listings.flatMap((listing) => {
    const skus = [listing.liveChannelSku, listing.channelSku, listing.product?.sku].filter((sku): sku is string => !!sku)
    const sameItem = new Set([listing.id, ...members.filter((m) => m.externalListingId === listing.externalListingId && m.channelConnectionId === listing.channelConnectionId).map((m) => m.id)])
    return presses.filter((press) => sameItem.has(press.channelListingId)).map((press) => ({
      id: press.id, syncType: 'CONTENT_UPDATE', targetChannel: 'EBAY', channelListingId: listing.id, createdAt: press.createdAt, payload: textsOfPress(press.payload, press.channelListingId === listing.id, skus),
    }))
  })
}
/** What a press sent for one listing of the item, by the names of a row. */
function textsOfPress(journal: unknown, own: boolean, skus: readonly string[]): Payload {
  const sent: Payload = {}
  const requests = ((journal ?? {}) as { requests?: Array<{ writes?: Array<{ field?: string; value?: { value?: unknown } }> }> }).requests ?? []
  for (const { field, value } of requests.flatMap((request) => request?.writes ?? [])) {
    if (field === 'title' || field === 'description') sent[field] = value?.value ?? null
    else if (field === 'pictures' && own) sent.images = value?.value ?? null
    else if (field === 'variationPictures') {
      const bySku = (value?.value as { bySku?: Record<string, unknown> } | undefined)?.bySku ?? {}
      const photos = skus.map((sku) => bySku[sku]).find(filled)
      if (photos) sent.images = photos
    }
  }
  return sent
}

/** The sender: the row as it may leave now (without the texts that a newer row carries), or the words why it stays. */
export async function textToSend<T extends TextRow>(row: T): Promise<{ row: T } | { replaced: string }> {
  if (!isTextRow(row)) return { row }
  const younger = await prisma.outboundSyncQueue.findMany({ where: { ...speaking([row.channelListingId!]), createdAt: { gt: row.createdAt } }, select: SELECT, orderBy: { createdAt: 'desc' } })
  const gone = await overtakenTexts(row, [...younger, ...await publishedAfter([row])])
  if (gone.size === 0) return { row }
  if (nothingLeft(row, gone)) return { replaced: REPLACED_TEXT_MESSAGE }
  return { row: { ...row, payload: Object.fromEntries(Object.entries(payloadOf(row)).filter(([key]) => !gone.has(key))) } }
}

/** The door: call it after the new rows of these listings are written. Takes away each older row that waits and has nothing new to say. */
export async function takeOlderTextsAway(db: { outboundSyncQueue: Prisma.TransactionClient['outboundSyncQueue'] }, listingIds: readonly (string | null)[]): Promise<number> {
  const ids = [...new Set(listingIds.filter((id): id is string => !!id))]
  if (ids.length === 0) return 0
  // A row on its way (IN_PROGRESS) is left alone; when it fails, the sender asks again.
  const waits: Prisma.OutboundSyncQueueWhereInput = { OR: [{ syncStatus: 'PENDING' }, { syncStatus: 'FAILED', isDead: false, nextRetryAt: { not: null } }] }
  const waiting = (await db.outboundSyncQueue.findMany({ where: { AND: [speaking(ids), waits] }, select: SELECT })).filter(isTextRow)
  const old: string[] = []
  for (const row of waiting) if (nothingLeft(row, await overtakenTexts(row, waiting))) old.push(row.id)
  if (old.length === 0) return 0
  return (await db.outboundSyncQueue.updateMany({ where: { id: { in: old }, ...waits }, data: { syncStatus: 'CANCELLED', errorMessage: REPLACED_TEXT_MESSAGE } })).count
}

/** Of these rows, the text rows with nothing new to say (`overtaken`), and all text rows (`texts`): "Send again" asks this. */
export async function overtakenTextRows(rowIds: readonly string[], cancelledToo: boolean): Promise<{ texts: Set<string>; overtaken: Set<string> }> {
  const rows = rowIds.length === 0 ? [] : (await prisma.outboundSyncQueue.findMany({ where: { id: { in: [...rowIds] }, syncType: { in: TEXT_ROWS }, targetChannel: { in: [...SENDS_ITS_OWN_TEXT] } }, select: SELECT })).filter(isTextRow)
  const overtaken = new Set<string>()
  if (rows.length) {
    const oldest = new Date(Math.min(...rows.map((row) => row.createdAt.getTime())))
    const younger = await prisma.outboundSyncQueue.findMany({ where: { ...speaking([...new Set(rows.map((row) => row.channelListingId!))], cancelledToo), createdAt: { gt: oldest } }, select: SELECT })
    const all: TextRow[] = [...younger, ...await publishedAfter(rows)]
    for (const row of rows) if (nothingLeft(row, await overtakenTexts(row, all))) overtaken.add(row.id)
  }
  return { texts: new Set(rows.map((row) => row.id)), overtaken }
}
