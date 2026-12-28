/**
 * Channels › Problems of one account: the groups as the page shows them, and the two presses that repair a group.
 *
 *   problemsOf     To solve · Muted · Solved in the last 7 days, each group with its products (photo, before → after).
 *   fixLook        "Fix 9": every product of a "missing field" group, what we know, the suggested value.
 *   fixSave        saves the values through the ONE door of the product sheet (`applyProductBulkSave`: its checks, its history,
 *                  its Undo), then sends the changes again that this field stopped. Nothing else is sent: a listing without a
 *                  stopped change is saved, and the answer says that it needs Publish.
 */
import { randomUUID } from 'node:crypto'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { resolveBatch } from '../pim/mapping/resolve-batch.service.js'
import { upsertValueMap } from '../pim/value-map.service.js'
import { applyProductBulkSave } from '../products/bulk-save.service.js'
import type { ProductBulkContext } from '../products/bulk-edit.service.js'
import { retryQueueRows } from '../sync-logs/queue-retry.service.js'
import { causeWords, channelName, fieldWords, type CauseKind } from './cause.js'
import { readFaults, type FaultChange, type FaultGroup, type FaultMember, type FaultState } from './faults.js'
import { namesOf } from './people.js'
import { suggestValues, type Suggestion } from './suggest.js'

/** Products that stand open in a group; the others are small photos and "and 7 more". */
export const SHOWN = 2
const FACES = 7
const SOLVED_DAYS = 7

export interface ChangeView { label: string; from: string | null; to: string | null; currency: string | null; note: string | null }
export interface ProblemProduct { listingId: string | null; productId: string | null; name: string; detail: string; photo: string | null; place: string; market: string | null; change: ChangeView | null }
export interface ProblemView {
  key: string
  kind: CauseKind
  tone: 'danger' | 'warning'
  title: string
  why: string
  /** `eBay says: “…”` or `Nexus says: “…”`. */
  says: { who: string; text: string; code: string | null } | null
  products: ProblemProduct[]
  faces: Array<string | null>
  total: number
  /** Changes of the group in Activity (`?problem=`); 0 = the channel only reported it. */
  changes: number
  /** The queue rows of the group that can go again (one press, the look before it counts them). */
  sendIds: string[]
  /** Which button the group gets: fill in the field, send again, or open them. */
  act: 'fix' | 'again' | 'open'
  link: { words: string; href: string } | null
  since: string
  state: FaultState
  stateBy: string | null
  stateAt: string | null
}
export interface ProblemsView { counts: Record<FaultState, number>; groups: ProblemView[] }

const LIMIT_HREF: Record<string, string> = { EBAY: 'https://www.ebay.com/sh/ovw' }
const LABEL: Record<FaultChange['kind'], string> = { price: 'Price', stock: 'Stock', other: 'Texts and data' }

/** The last good answer after the last fault: "eBay answers again". Null = it was asked and still fails; undefined = nobody asked since. */
async function answersSince(accountId: string, last: Date): Promise<string | null | undefined> {
  const [good, sent, any] = await Promise.all([
    prisma.outboundApiCallLog.findFirst({ where: { connectionId: accountId, success: true, createdAt: { gt: last } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    prisma.outboundSyncQueue.findFirst({ where: { channelConnectionId: accountId, syncStatus: 'SUCCESS', syncedAt: { gt: last } }, orderBy: { syncedAt: 'asc' }, select: { syncedAt: true } }),
    prisma.outboundApiCallLog.findFirst({ where: { connectionId: accountId, createdAt: { gt: last } }, select: { id: true } }),
  ])
  const first = [good?.createdAt, sent?.syncedAt].filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0]
  return first ? first.toISOString() : any ? null : undefined
}

const newest = (member: FaultMember): FaultChange | null => [...member.changes].sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null
function changeView(group: FaultGroup, member: FaultMember, hint: Suggestion | undefined): ChangeView | null {
  if (group.cause.kind === 'MISSING') return { label: fieldWords(group.channel, group.cause.field!), from: null, to: hint?.value ?? null, currency: null, note: hint ? (hint.value ? `from ${hint.from}` : `we know: ${hint.known}`) : 'Nexus knows nothing for it' }
  const change = newest(member)
  return change ? { label: LABEL[change.kind], from: change.from, to: change.to, currency: change.currency, note: null } : null
}

async function viewsOf(groups: readonly FaultGroup[], shown = SHOWN): Promise<ProblemView[]> {
  const [faces, names, hints, answers] = await Promise.all([
    lineProducts(groups.flatMap((g) => g.members.slice(0, shown + FACES).map((m) => m.productId))),
    namesOf(groups.map((g) => g.stateBy?.userId)),
    Promise.all(groups.map((g) => (g.cause.kind === 'MISSING' ? suggestValues(g.channel, g.cause.field!, g.members) : null))),
    Promise.all(groups.map((g) => (g.cause.kind === 'NO_ANSWER' ? answersSince(g.accountId, g.last) : undefined))),
  ])
  return groups.map((g, i): ProblemView => {
    const hint = hints[i]
    const suggested = hint ? [...hint.values()].filter((h) => h.value).length : undefined
    const { title, why } = causeWords(g.cause, g.channel, { ...g.count, suggested, answersSince: answers[i] })
    const rows = g.members.map((m): ProblemProduct => {
      const face = productOf(faces, m.productId)
      return { listingId: m.listingId, productId: m.productId, name: face.title ?? m.sku ?? 'Unknown product', detail: [m.sku, face.variant].filter(Boolean).join(' · '), photo: face.thumbnailUrl, place: placeName(g.channel, m.market), market: m.market, change: changeView(g, m, m.listingId ? hint?.get(m.listingId) : undefined) }
    })
    return {
      key: g.cause.key, kind: g.cause.kind, tone: g.cause.tone, title, why,
      says: g.words ? { who: g.words.fromChannel ? channelName(g.channel) : 'Nexus', text: g.words.text, code: g.words.code } : null,
      products: rows.slice(0, shown), faces: rows.slice(shown, shown + FACES).map((r) => r.photo), total: rows.length, changes: g.count.changes,
      sendIds: g.cause.again ? g.members.flatMap((m) => m.changes.map((c) => c.rowId)) : [],
      act: g.cause.kind === 'MISSING' ? 'fix' : g.cause.again && g.count.changes > 0 ? 'again' : 'open',
      link: g.cause.kind === 'LIMIT' && LIMIT_HREF[g.channel] ? { words: `Ask ${channelName(g.channel)} for a higher limit`, href: LIMIT_HREF[g.channel] } : null,
      since: g.since.toISOString(), state: g.state,
      stateBy: g.stateBy ? names.get(g.stateBy.userId ?? '') ?? null : null, stateAt: g.stateBy?.at.toISOString() ?? null,
    }
  })
}

export async function problemsOf(accountId: string, show: FaultState = 'open', now = new Date()): Promise<ProblemsView> {
  const all = (await readFaults({ accountId, now })).filter((g) => g.state !== 'solved' || (g.stateBy && now.getTime() - g.stateBy.at.getTime() <= SOLVED_DAYS * 24 * 3600_000))
  const counts: ProblemsView['counts'] = { open: 0, muted: 0, solved: 0 }
  for (const g of all) counts[g.state]++
  return { counts, groups: await viewsOf(all.filter((g) => g.state === show)) }
}

/** One group with every product ("and 7 more"). Null = it is gone. */
export async function problemOf(accountId: string, key: string): Promise<ProblemView | null> {
  const group = (await readFaults({ accountId })).find((g) => g.cause.key === key)
  return group ? (await viewsOf([group], Number.MAX_SAFE_INTEGER))[0] : null
}

type Placed = FaultMember & { listingId: string; productId: string; market: string }
const isPlaced = (m: FaultMember): m is Placed => !!m.listingId && !!m.productId && !!m.market
const placeOf = (m: { productId: string; market: string; aliasKey: string }) => `${m.productId}|${m.market}|${m.aliasKey}`

export interface FixRow { listingId: string; productId: string; name: string; detail: string; photo: string | null; market: string; known: string | null; value: string; suggested: string | null; from: string | null; /** The words the channel takes; empty = free text. */ options: string[]; canKeep: boolean; /** Why this row cannot be filled in here; null = it can. */ held: string | null }
export interface FixLook { key: string; field: string; words: string; place: string; channel: string; rows: FixRow[] }
/** What the "Fix" window shows. Null = the group is gone, or it is not about a missing field. */
export async function fixLook(accountId: string, key: string): Promise<FixLook | null> {
  const group = (await readFaults({ accountId })).find((g) => g.cause.key === key)
  if (!group || group.cause.kind !== 'MISSING' || !group.cause.field) return null
  const members = group.members.filter(isPlaced)
  const [faces, hints, fields] = await Promise.all([lineProducts(members.map((m) => m.productId)), suggestValues(group.channel, group.cause.field, members), fieldsOrNone(group, members)])
  return {
    key, field: group.cause.field, words: fieldWords(group.channel, group.cause.field), place: placeName(group.channel, group.cause.market), channel: group.channel,
    rows: members.map((m) => {
      const face = productOf(faces, m.productId), hint = hints.get(m.listingId), field = fields?.get(placeOf(m))
      return { listingId: m.listingId, productId: m.productId, name: face.title ?? m.sku ?? '', detail: [m.sku, face.variant].filter(Boolean).join(' · '), photo: face.thumbnailUrl, market: m.market, known: hint?.known ?? null, value: hint?.value ?? '', suggested: hint?.value ?? null, from: hint?.from ?? null, options: field?.options ?? [], canKeep: !!hint?.own && !!field?.usesList, held: field ? null : fields ? NO_FIELD : NOT_READ }
    }),
  }
}

export interface FixAnswer {
  saved: number
  /** Changes that go out again now. */
  sent: number
  /** Saved, but nothing waited for it: the listing gets the value with its next Publish. */
  needPublish: number
  refused: Array<{ listingId: string; words: string }>
  /** Words kept in the value list for new products. */
  kept: number
}
interface CatalogueField { sheetKey: string; fieldKey: string; options?: readonly string[] | null; channelStore?: { path?: readonly string[] } | null }
interface SheetField { key: string; options: string[]; /** The rule of the field reads the value list: a word kept there works for new products too. */ usesList: boolean }
/**
 * The field as the product sheet knows it for each product (its category decides): eBay's "Marca" is the sheet's `brand`.
 * A product without a field of this name is left out: the sheet has no place for the value.
 */
async function sheetFields(group: FaultGroup, members: ReadonlyArray<{ productId: string; market: string; aliasKey: string }>): Promise<Map<string, SheetField>> {
  const wanted = group.cause.field!.toLowerCase(), out = new Map<string, SheetField>()
  const places = new Map<string, { market: string; aliasKey: string; ids: string[] }>()
  for (const m of members) { const id = `${m.market}|${m.aliasKey}`; places.set(id, { market: m.market, aliasKey: m.aliasKey, ids: [...(places.get(id)?.ids ?? []), m.productId] }) }
  for (const place of places.values()) {
    // One product at a time names its own category's fields; the resolver answers a whole list with one catalogue.
    const read = await resolveBatch({ channel: group.channel, marketplace: place.market, channelConnectionId: group.accountId, aliasKey: place.aliasKey, productIds: place.ids, includeCatalogue: true } as never) as unknown as
      { catalogue: { fields: CatalogueField[] }; products: Array<{ productId: string; cells: Record<string, { rule?: { transforms?: Array<{ type: string }> } }> }> }
    const field = read.catalogue.fields.find((f) => f.channelStore?.path?.at(-1)?.toLowerCase() === wanted) ?? read.catalogue.fields.find((f) => [f.fieldKey, f.sheetKey].some((k) => k.toLowerCase() === wanted))
    if (!field) continue
    for (const product of read.products) {
      const cell = product.cells[field.sheetKey]
      if (cell) out.set(`${product.productId}|${place.market}|${place.aliasKey}`, { key: field.sheetKey, options: [...(field.options ?? [])], usesList: !!cell.rule?.transforms?.some((t) => t.type === 'valueMap') })
    }
  }
  return out
}
/** The channel's rules can be out of reach (an account without a sign-in): then no row can be filled in, and each says why. */
const fieldsOrNone = (group: FaultGroup, members: readonly Placed[]) => sheetFields(group, members).catch((error: unknown) => { logger.warn('[channel-desk] the fields of a channel could not be read', { channel: group.channel, error: error instanceof Error ? error.message : String(error) }); return null })
const NO_FIELD = 'The sheet of this product has no such field. Choose its category first.'
const NOT_READ = 'Nexus could not read the fields of the channel now. Open the product, or try again later.'

export async function fixSave(input: { accountId: string; key: string; values: ReadonlyArray<{ listingId: string; value: string }>; keep: boolean }, context: ProductBulkContext): Promise<FixAnswer | null> {
  const group = (await readFaults({ accountId: input.accountId })).find((g) => g.cause.key === input.key)
  if (!group || group.cause.kind !== 'MISSING' || !group.cause.field) return null
  const { channel, cause } = group
  const field = cause.field!
  const wanted = new Map(input.values.map((v) => [v.listingId, v.value.trim()]))
  const asked = group.members.filter(isPlaced).filter((m) => !!wanted.get(m.listingId))
  const fields = await fieldsOrNone(group, asked)
  const members = asked.filter((m) => fields?.has(placeOf(m)))
  const refused: FixAnswer['refused'] = asked.filter((m) => !fields?.has(placeOf(m))).map((m) => ({ listingId: m.listingId, words: fields ? NO_FIELD : NOT_READ }))
  if (!fields || members.length === 0) return { saved: 0, sent: 0, needPublish: 0, refused, kept: 0 }
  const result = await applyProductBulkSave({
    operationId: randomUUID(), startDrafts: false,
    units: members.map((m) => ({
      key: m.listingId,
      changes: [{ id: m.productId, field: `attr_${fields.get(placeOf(m))!.key}`, value: wanted.get(m.listingId)!, target: 'channel', intent: 'set' }],
      marketplaceContexts: [{ channel, marketplace: m.market, accountId: input.accountId, aliasKey: m.aliasKey }],
    })) as never,
  }, context)
  const good = new Set<string>()
  for (const unit of result.units) {
    const body = unit.body as { error?: string; errors?: Array<{ error: string }>; warnings?: Array<{ warning: string }> }
    const no = body.errors?.[0]?.error ?? (unit.status >= 400 ? body.error ?? 'It could not be saved.' : null)
    if (no) refused.push({ listingId: unit.key, words: no })
    else good.add(unit.key)
  }
  const saved = members.filter((m) => good.has(m.listingId))
  const rows = saved.flatMap((m) => m.changes.map((c) => c.rowId))
  const again = rows.length > 0 ? await retryQueueRows({ ids: rows }) : { count: 0 }
  let kept = 0
  if (input.keep && saved.length > 0) {
    const hints = await suggestValues(channel, field, group.members)
    const words = new Map<string, { attribute: string; word: string; to: string }>()
    for (const m of saved) {
      const own = fields.get(placeOf(m))!.usesList ? hints.get(m.listingId)?.own : null
      if (own) words.set(`${own.attribute}|${own.word}`, { ...own, to: wanted.get(m.listingId)! })
    }
    for (const w of words.values()) { await upsertValueMap({ channel, marketplace: cause.market, attribute: w.attribute, fromValue: w.word, toValue: w.to, confidence: 'MANUAL', reviewed: true }); kept++ }
  }
  return { saved: saved.length, sent: again.count, needPublish: saved.filter((m) => m.changes.length === 0).length, refused, kept }
}
