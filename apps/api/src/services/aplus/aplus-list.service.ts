/**
 * Content 2026-12-24 — the two views of the page: the list (a line for each document, a column for each country, and the products
 * without A+) and one document for the editor and the send window. Every state is Amazon's word from the last read, or "Draft".
 */
import prisma from '../../db.js'
import { factHash } from '../agents/tool-types.js'
import type { AplusPlacedMessage } from './aplus-client.js'
import { openChecks, type AplusCheck } from './aplus-checks.js'
import { amazonFamilies, amazonPicture, assetIdsOf, avoidRows, checksOf, firstPicture, languageOf, picturesById, shownNow, type Family } from './aplus-facts.js'
import { aplusParts, tierOf, isAplusModuleType } from './aplus-modules.js'
import type { DraftModule } from './aplus-old-modules.js'
import { aplusMarkets, type AplusMarketView } from './aplus-read.service.js'
import { cannotSendAplus, lastSends, lostSendRefusal, sendDoor, sendView, uploadedPictures, type SendRow, type SendView } from './aplus-send.service.js'
import { amazonAsinsOf, amazonDocumentOf, asinsOf, bringOldRowsIn, draftOf, findDoc, groupOf, lastLiveVersion, LIVE_ROW, modulesOf, oldRowsWait, publishedOn, refuse, withParts, type DocKind, type DocRow } from './aplus-store.service.js'

export type DocState = 'live' | 'checking' | 'refused' | 'draft' | 'sending' | 'approved' | 'unknown'
export interface CellView {
  id: string; state: DocState; at: string | null; revision: number
  /** Amazon's words (refused), each with its place. */
  words: AplusPlacedMessage[]
  /** For a person: why it is a draft that was not sent, or what is odd. */
  note: string | null
  /** Buyers still see an older version, of this day; null = they see none; undefined = this state shows it itself. */
  buyersSee?: string | null
  seeUrl: string | null
}

/** Where a document stands. `changedAt` beats Amazon's word: what a person changed is a draft until it is sent. */
export function docState(row: Pick<DocRow, 'status' | 'changedAt' | 'amazonReadAt' | 'amazonGoneAt' | 'amazonUpdatedAt' | 'amazonMessages' | 'amazonAsins' | 'updatedAt' | 'amazonDocumentId'>, send?: SendRow | null): Pick<CellView, 'state' | 'at' | 'words' | 'note'> {
  const at = (date: Date | null | undefined) => date?.toISOString() ?? null
  if (send && ['WAITING', 'WORKING'].includes(send.status)) return { state: 'sending', at: at(send.createdAt), words: [], note: null }
  const last = send?.finishedAt && (!row.changedAt || send.finishedAt >= row.changedAt) && (!row.amazonReadAt || send.finishedAt >= row.amazonReadAt || !!row.changedAt) ? sendView(send) : null
  if (last?.status === 'UNKNOWN') return { state: 'unknown', at: last.finishedAt, words: [], note: last.message }
  if (last?.status === 'FAILED' && last.messages.length) return { state: 'refused', at: last.finishedAt, words: last.messages, note: null }
  const note = last?.status === 'FAILED' ? last.message : null
  if (row.amazonGoneAt) return { state: 'draft', at: at(row.changedAt ?? row.amazonGoneAt), words: [], note: 'Amazon does not have this document any more.' }
  if (row.changedAt || !row.amazonReadAt) return { state: 'draft', at: at(row.changedAt ?? row.updatedAt), words: [], note }
  switch (row.status) {
    case 'APPROVED': case 'PUBLISHED': return publishedOn(row).length ? { state: 'live', at: at(row.amazonUpdatedAt), words: [], note: null } : { state: 'approved', at: at(row.amazonUpdatedAt), words: [], note: 'Amazon said yes, but no product shows it.' }
    case 'SUBMITTED': return { state: 'checking', at: at(row.amazonUpdatedAt), words: [], note: null }
    case 'REJECTED': { const words = Array.isArray(row.amazonMessages) ? (row.amazonMessages as unknown as AplusPlacedMessage[]) : []; return { state: 'refused', at: at(row.amazonUpdatedAt), words, note: words.length ? null : 'Amazon gives no reason to Nexus. It stands in Seller Central, under A+ content.' } }
    default: return { state: 'draft', at: at(row.amazonUpdatedAt ?? row.updatedAt), words: [], note: note ?? 'A draft at Amazon.' }
  }
}

const premium = (modules: readonly DraftModule[], badges: readonly string[]) => badges.includes('PREMIUM') || modules.some(m => isAplusModuleType(m.type) && tierOf(m.type) === 'PREMIUM')
const cellOf = (row: DocRow, send: SendRow | undefined, live: { at: string } | undefined, host: string): CellView => {
  const base = docState(row, send), shown = publishedOn(row)
  return { id: row.id, revision: row.revision, ...base, seeUrl: shown.length ? `https://www.${host}/dp/${shown[0]}` : null,
    ...(base.state !== 'live' && shown.length ? { buyersSee: live?.at ?? row.publishedAt?.toISOString() ?? 'older' } : {}) }
}
const isStory = (kind: string) => kind === 'BRAND_STORY'

export interface DocLine { id: string; name: string; brand: string | null; photo: string | null; premium: boolean; modules: number; products: number; productNames: string; asins: number; cells: Record<string, CellView> }
export interface AplusList {
  markets: AplusMarketView[]; docs: DocLine[]
  without: Array<{ productId: string; name: string; photo: string | null; asins: number; markets: string[]; like: { id: string; name: string } | null }>
  withoutTotal: number
  /** False: no market was ever read, so nobody knows whether these products have A+ at Amazon. */
  readOnce: boolean
  send: ReturnType<typeof sendDoor>
  brands: string[]
}

export async function listAplus(kind: DocKind, options: { without?: number } = {}): Promise<AplusList> {
  if (await oldRowsWait()) await bringOldRowsIn()
  const markets = await aplusMarkets(), codes = markets.map(m => m.code)
  const rows = await prisma.aPlusContent.findMany({ where: { kind, ...LIVE_ROW }, include: withParts, orderBy: { createdAt: 'asc' } })
  const ids = rows.map(r => r.id)
  const [sends, live, pictures, families, uploaded] = await Promise.all([lastSends(ids), lastLiveVersion(ids), picturesById(rows.flatMap(r => assetIdsOf(draftOf(r)))), amazonFamilies(codes), uploadedPictures(ids)])
  const byAsin = new Map<string, Family>()
  for (const family of families) for (const set of Object.values(family.asins)) for (const asin of set) byAsin.set(asin, family)
  const back = await picturesById(Object.values(uploaded))
  const photoOf = (row: DocRow) => { const modules = draftOf(row), own = modules.flatMap(m => aplusParts(m.type, m.payload)).find(p => p.kind === 'image' && typeof p.value.uploadDestinationId === 'string' && uploaded[p.value.uploadDestinationId as string]); return firstPicture(modules, pictures) && !(own && own.kind === 'image' && back.get(uploaded[own.value.uploadDestinationId as string])?.url) ? firstPicture(modules, pictures) : own && own.kind === 'image' ? back.get(uploaded[own.value.uploadDestinationId as string])?.url ?? null : null }

  const groups = new Map<string, DocRow[]>()
  for (const row of rows) groups.set(groupOf(row), [...(groups.get(groupOf(row)) ?? []), row])
  const host = new Map(markets.map(m => [m.code, m.host]))
  const covered = new Set<string>()
  const docs = [...groups].map(([id, group]): DocLine => {
    const order = (r: DocRow) => { const i = codes.indexOf(r.marketplace); return i < 0 ? codes.length : i }
    const sorted = [...group].sort((a, b) => order(a) - order(b)), first = sorted.find(r => r.id === id) ?? sorted[0], modules = draftOf(first)
    const asins = new Set(group.flatMap(r => [...asinsOf(r), ...amazonAsinsOf(r).map(a => a.asin)])), products = [...new Set([...asins].map(a => byAsin.get(a)).filter((f): f is Family => !!f))]
    if (kind === 'APLUS') products.forEach(p => covered.add(p.id))
    return { id, name: first.name, brand: first.brand, photo: sorted.map(photoOf).find(Boolean) ?? products[0]?.photo ?? null, premium: premium(modules, first.amazonBadges), modules: Math.max(...group.map(r => draftOf(r).length)), products: products.length, productNames: products.map(p => p.name).join(' '), asins: asins.size,
      cells: Object.fromEntries(sorted.map(r => [r.marketplace, cellOf(r, sends.get(r.id), live.get(r.id), host.get(r.marketplace) ?? 'amazon.com')])) }
  })
  // What needs a person first: refused, then not known, then drafts; the rest by name.
  const rank = (doc: DocLine) => Math.min(...Object.values(doc.cells).map(c => ({ refused: 0, unknown: 1, draft: 2, sending: 3, checking: 4, approved: 5, live: 6 })[c.state]))
  docs.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  const naked = kind === 'APLUS' ? families.filter(f => !covered.has(f.id)) : []
  const likeOf = (family: Family) => { const found = docs.find(d => Object.values(d.cells).some(c => c.state === 'live') && (d.brand ?? '') === (family.brand ?? '')) ?? docs.find(d => Object.values(d.cells).some(c => c.state === 'live')); return found ? { id: found.id, name: found.name } : null }
  return { markets, docs, withoutTotal: naked.length, readOnce: markets.some(m => m.readAt), send: sendDoor(),
    without: naked.slice(0, options.without ?? 50).map(f => ({ productId: f.id, name: f.name, photo: f.photo, asins: new Set(Object.values(f.asins).flat()).size, markets: codes.filter(c => f.asins[c]?.length), like: likeOf(f) })),
    brands: [...new Set([...families.map(f => f.brand), ...docs.map(d => d.brand)].filter((b): b is string => !!b))].sort() }
}

// ── One document ────────────────────────────────────────────────────────────────────────────────────

export interface ShownOn { productId: string | null; name: string; photo: string | null; asins: string[] }
export interface DocView {
  id: string; group: string; kind: DocKind; name: string; brand: string | null; market: string; marketName: string; host: string; locale: string; language: string; revision: number; premium: boolean
  cell: CellView; changedAt: string | null; atAmazon: boolean
  modules: DraftModule[]; asins: string[]; english: Record<string, string>
  /** By the id a module names: a library picture (`pi_…`, `da_…`), or Amazon's own number. */
  pictures: Record<string, { url: string | null; width: number | null; height: number | null; name: string; alt?: Record<string, string> }>
  shownOn: ShownOn[]
  countries: Array<{ market: string; name: string; language: string; id: string | null; state: DocState | null }>
  checks: AplusCheck[]
  send: { why: string | null; last: SendView | null }
}

export async function pictureMap(row: DocRow, modules: readonly DraftModule[]): Promise<DocView['pictures']> {
  const uploaded = await uploadedPictures([row.id]), numbers = modules.flatMap(m => aplusParts(m.type, m.payload).flatMap(p => p.kind === 'image' && typeof p.value.uploadDestinationId === 'string' ? [p.value.uploadDestinationId as string] : []))
  const found = await picturesById([...assetIdsOf(modules), ...numbers.map(n => uploaded[n]).filter(Boolean)])
  return Object.fromEntries([...[...found].map(([id, p]) => [id, p] as const), ...numbers.map(n => { const own = uploaded[n] ? found.get(uploaded[n]) : undefined; return [n, own ?? { url: amazonPicture(n), width: null, height: null, name: 'Picture at Amazon' }] as const })])
}

export async function shownOnOf(asins: readonly string[], market: string, row?: DocRow): Promise<ShownOn[]> {
  const families = asins.length ? await amazonFamilies([market], { asins: [...asins] }) : [], left = new Set(asins)
  const out = families.map((f): ShownOn => { const mine = (f.asins[market] ?? []).filter(a => left.has(a)); mine.forEach(a => left.delete(a)); return { productId: f.id, name: f.name, photo: f.photo, asins: mine } }).filter(x => x.asins.length)
  const titles = new Map(row ? amazonAsinsOf(row).map(a => [a.asin, a]) : [])
  return [...out, ...[...left].map(asin => ({ productId: null, name: titles.get(asin)?.title ?? asin, photo: titles.get(asin)?.imageUrl ?? null, asins: [asin] }))]
}

export async function docView(id: string): Promise<DocView> {
  const row = await findDoc(id), modules = draftOf(row), markets = await aplusMarkets(), market = markets.find(m => m.code === row.marketplace)
  const group = groupOf(row), others = await prisma.aPlusContent.findMany({ where: { ...LIVE_ROW, OR: [{ id: group }, { masterContentId: group }] }, include: withParts }), ids = others.map(o => o.id)
  const pictures = await pictureMap(row, modules), avoid = await avoidRows(row.brand, languageOf(row.locale))
  const [sends, live, checks, shownOn] = await Promise.all([lastSends(ids), lastLiveVersion([id]), checksOf(row, { pictures: new Map(Object.entries(pictures)), avoid }), shownOnOf(asinsOf(row), row.marketplace, row)])
  const last = sends.get(id)
  return {
    id, group, kind: row.kind as DocKind, name: row.name, brand: row.brand, market: row.marketplace, marketName: market?.name ?? row.marketplace, host: market?.host ?? 'amazon.com', locale: row.locale, language: languageOf(row.locale), revision: row.revision, premium: premium(modules, row.amazonBadges),
    cell: cellOf(row, last, live.get(id), market?.host ?? 'amazon.com'), changedAt: row.changedAt?.toISOString() ?? null, atAmazon: !!row.amazonDocumentId && !!row.amazonReadAt && !row.amazonGoneAt,
    modules, asins: asinsOf(row), english: (row.english ?? {}) as Record<string, string>, pictures, shownOn, checks,
    countries: markets.map(m => { const other = others.find(o => o.marketplace === m.code); return { market: m.code, name: m.name, language: m.language, id: other?.id ?? null, state: other ? docState(other, sends.get(other.id)).state : null } }),
    send: { why: cannotSendAplus(asinsOf(row)) ?? await lostSendRefusal(row, last ?? null), last: last ? sendView(last) : null },
  }
}

// ── The last question before the send ───────────────────────────────────────────────────────────────

export interface SendPreview {
  id: string; revision: number; marketName: string; host: string; name: string; open: number
  /** How many of its ASINs show an A+ (or a Brand Story) now; null = this market was never read. */
  replaces: number | null
  readAt: string | null
  now: { id: string; name: string; at: string | null; modules: DraftModule[]; pictures: DocView['pictures'] } | null
  /** Other documents that lose some ASINs too. */
  others: Array<{ name: string; asins: number }>
  /** What stands under "Now" today: the send stops when Amazon shows something else. */
  keys: string[]
  /** The modules that are not the same as in "Now" (0-based). */
  changed: number[]
  why: string | null
}
const sameModule = (m: DraftModule) => factHash({ type: m.type, payload: JSON.parse(JSON.stringify(m.payload, (key, value) => (['imageCropSpecification', 'decoratorSet'].includes(key) ? undefined : value))) })
export async function sendPreview(id: string): Promise<SendPreview> {
  const view = await docView(id), row = await findDoc(id), market = (await aplusMarkets()).find(m => m.code === row.marketplace)
  if (!market) return refuse('This country is not one of your Amazon markets any more.')
  const shown = await shownNow(row.kind, row.marketplace), counts = new Map<string, number>()
  for (const asin of view.asins) { const doc = shown.get(asin); if (doc) counts.set(doc, (counts.get(doc) ?? 0) + 1) }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]), rows = ranked.length ? await prisma.aPlusContent.findMany({ where: { id: { in: ranked.map(([doc]) => doc) } }, include: withParts }) : []
  const live = await lastLiveVersion(rows.map(r => r.id)), main = rows.find(r => r.id === ranked[0]?.[0])
  const seen = main ? live.get(main.id) : undefined, theirs = main ? seen?.snapshot.modules ?? (main.status === 'APPROVED' ? modulesOf(amazonDocumentOf(main)) : []) : []
  const uploaded = main && main.id === id ? await uploadedPictures([id]) : {}
  // The same picture before and after its upload is the same picture.
  const plain = (m: DraftModule): DraftModule => JSON.parse(JSON.stringify(m, (key, value) => (key === 'uploadDestinationId' && uploaded[value as string] ? `=${uploaded[value as string]}` : key === 'assetId' ? `=${value as string}` : value)).replace(/"uploadDestinationId":"=/g, '"assetId":"='))
  const before = new Set(theirs.map(m => sameModule(plain(m))))
  return { id, revision: view.revision, marketName: view.marketName, host: view.host, name: view.name, open: openChecks(view.checks), why: view.send.why,
    replaces: market.readAt ? ranked.reduce((n, [, count]) => n + count, 0) : null, readAt: market.readAt,
    now: main ? { id: main.id, name: main.name, at: seen?.at ?? main.publishedAt?.toISOString() ?? null, modules: theirs, pictures: await pictureMap(main, theirs) } : null,
    others: ranked.slice(1).map(([doc, asins]) => ({ name: rows.find(r => r.id === doc)?.name ?? 'Another document', asins })), keys: rows.map(r => r.amazonDocumentId).filter((k): k is string => !!k).sort(),
    changed: view.modules.flatMap((m, i) => before.has(sameModule(plain(m))) ? [] : [i]) }
}

/** "Add products": the products with an ASIN in this country, with the document they show now. */
export async function productChoices(kind: DocKind, market: string, query: string): Promise<Array<{ productId: string; name: string; sku: string; photo: string | null; asins: string[]; on: string | null }>> {
  const families = await amazonFamilies([market]), rows = await prisma.aPlusContent.findMany({ where: { kind, marketplace: market, ...LIVE_ROW }, select: { name: true, asinAttachments: { select: { asin: true } } } })
  const on = new Map(rows.flatMap(r => r.asinAttachments.map(a => [a.asin, r.name] as const))), q = query.trim().toLowerCase()
  return families.filter(f => !q || `${f.name} ${f.sku} ${(f.asins[market] ?? []).join(' ')}`.toLowerCase().includes(q)).slice(0, 200).map(f => ({ productId: f.id, name: f.name, sku: f.sku, photo: f.photo, asins: f.asins[market] ?? [], on: (f.asins[market] ?? []).map(a => on.get(a)).find(Boolean) ?? null }))
}

// ── The addresses of the old pages (routes/content-moved.routes.ts) ─────────────────────────────────

const oldView = (row: DocRow) => ({ id: row.id, name: row.name, brand: row.brand, marketplace: row.marketplace, locale: languageOf(row.locale), status: row.amazonReadAt && !row.changedAt ? row.status : 'DRAFT', state: docState(row).state, updatedAt: row.updatedAt.toISOString(),
  amazonDocumentId: row.amazonReadAt ? row.amazonDocumentId : null, _count: { modules: row.modules.length, asinAttachments: row.asinAttachments.length } })
export interface OldQuery { marketplace?: string; brand?: string; search?: string; asin?: string; limit?: string }
export async function oldList(kind: DocKind, q: OldQuery) {
  const rows = await prisma.aPlusContent.findMany({ where: { kind, ...LIVE_ROW, ...(q.marketplace ? { marketplace: q.marketplace.replace(/^AMAZON_/, '') } : {}), ...(q.brand ? { brand: q.brand } : {}), ...(q.asin?.trim() ? { asinAttachments: { some: { asin: q.asin.trim() } } } : {}), ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' as const } } : {}) },
    orderBy: { updatedAt: 'desc' }, take: Math.min(Math.max(Number(q.limit) || 100, 1), 500), include: withParts })
  return rows.map(oldView)
}
export async function oldDoc(kind: DocKind, id: string) {
  const row = await prisma.aPlusContent.findFirst({ where: { kind, ...LIVE_ROW, OR: [{ id }, { sourceKey: `STORY:${id}` }] }, include: withParts })
  return row && { ...oldView(row), modules: draftOf(row), asins: asinsOf(row) }
}
