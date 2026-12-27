/**
 * Content 2026-12-24 — the ONE writer of the A+ tables (APlusContent, APlusModule, APlusContentAsin, APlusContentVersion):
 * the page (Content › A+ content, Brand Story), Claude's A+ tools and the read from Amazon all write through here
 * (aplus-one-writer.vitest.test.ts holds it).
 *
 * A row is one document in one Amazon market, A+ or Brand Story (`kind`). It holds two things side by side:
 *   - the draft: `name`, its modules and its ASINs, with `changedAt` when a person changed it after Amazon's last version;
 *   - what Amazon said last: `status` and the `amazon…` fields. Only `keepFromAmazon` writes them, from an answer of Amazon.
 * So "live", "checking" and "refused" are never Nexus's own words. An old row with a status nobody read from Amazon is a draft.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { normalizeLanguage } from '../pim/content-language.js'
import { languageTag, marketLanguages } from '../pim/market-languages.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import type { AplusAsin, AplusDocument, AplusMetadata, AplusPlacedMessage } from './aplus-client.js'
import { documentHash, isAplusModuleType, normalizeAmazonDocument, payloadKeyOf } from './aplus-modules.js'
import { hasOldModules, inAmazonModules, type DraftModule } from './aplus-old-modules.js'

export type DocKind = 'APLUS' | 'BRAND_STORY'
export const refuse = (message: string, status = 409): never => { throw new WorkspaceScopeError(message, status) }
export const GONE = 'This document is not here any more. Reload the page.'
const json = (value: unknown) => value as Prisma.InputJsonValue

export const withParts = { modules: { orderBy: { position: 'asc' as const } }, asinAttachments: { orderBy: { asin: 'asc' as const } } } satisfies Prisma.APlusContentInclude
export type DocRow = Prisma.APlusContentGetPayload<{ include: typeof withParts }>

export interface AmazonAsin { asin: string; badges: string[]; parent: string | null; title: string | null; imageUrl: string | null }
export const amazonAsinsOf = (row: { amazonAsins: unknown }): AmazonAsin[] => (Array.isArray(row.amazonAsins) ? (row.amazonAsins as AmazonAsin[]) : [])
export const publishedOn = (row: { amazonAsins: unknown }) => amazonAsinsOf(row).filter(a => a.badges.includes('CONTENT_PUBLISHED')).map(a => a.asin)
export const amazonDocumentOf = (row: { amazonDocument: unknown }) => (row.amazonDocument && typeof row.amazonDocument === 'object' ? (row.amazonDocument as unknown as AplusDocument) : null)
export const draftOf = (row: DocRow): DraftModule[] => inAmazonModules(row.modules).modules
export const asinsOf = (row: DocRow) => row.asinAttachments.map(a => a.asin)
/** The rows of one document in several countries share this. */
export const groupOf = (row: { id: string; masterContentId: string | null }) => row.masterContentId ?? row.id
export const LIVE_ROW = { isPattern: false, removedAt: null } satisfies Prisma.APlusContentWhereInput

/** Amazon's module objects as the draft keeps them: the type and the payload under its key. */
export const modulesOf = (document: AplusDocument | null): DraftModule[] =>
  (document ? normalizeAmazonDocument(document).contentModuleList : []).map(m => ({ type: m.contentModuleType, payload: ((isAplusModuleType(m.contentModuleType) ? m[payloadKeyOf(m.contentModuleType)] : {}) ?? {}) as Record<string, unknown> }))

export async function findDoc(id: string): Promise<DocRow> {
  return (await prisma.aPlusContent.findFirst({ where: { id, ...LIVE_ROW }, include: withParts })) ?? refuse(GONE, 404)
}

type Tx = Prisma.TransactionClient
async function putParts(tx: Tx, id: string, parts: { modules?: readonly DraftModule[]; asins?: readonly string[] }) {
  if (parts.modules) {
    await tx.aPlusModule.deleteMany({ where: { contentId: id } })
    if (parts.modules.length) await tx.aPlusModule.createMany({ data: parts.modules.map((m, position) => ({ contentId: id, type: m.type, position, payload: json(m.payload) })) })
  }
  if (parts.asins) {
    await tx.aPlusContentAsin.deleteMany({ where: { contentId: id } })
    const known = new Map((parts.asins.length ? await tx.channelListing.findMany({ where: { channel: 'AMAZON', externalListingId: { in: [...parts.asins] } }, select: { externalListingId: true, productId: true } }) : []).map(l => [l.externalListingId, l.productId]))
    if (parts.asins.length) await tx.aPlusContentAsin.createMany({ data: [...new Set(parts.asins)].map(asin => ({ contentId: id, asin, productId: known.get(asin) ?? null })) })
  }
}

// ── Versions ────────────────────────────────────────────────────────────────────────────────────────

/** Why a version was kept. `live`: what buyers saw, from a read of Amazon; `amazonAt` = Amazon's time of it. */
export type VersionReason = 'manual_save' | 'pre_submit' | 'pre_rollback' | 'live'
export interface Snapshot { name: string; locale: string; modules: DraftModule[]; asins?: string[]; amazonAt?: string; actorId?: string | null }

async function keepVersion(tx: Tx, contentId: string, reason: VersionReason, snapshot: Snapshot): Promise<number> {
  const last = await tx.aPlusContentVersion.findFirst({ where: { contentId }, orderBy: { version: 'desc' }, select: { version: true } })
  const version = (last?.version ?? 0) + 1
  await tx.aPlusContentVersion.create({ data: { contentId, version, reason, snapshot: json({ ...snapshot, modules: snapshot.modules.map((m, position) => ({ ...m, position })) }) } })
  return version
}
const snapshotOf = (row: DocRow, actorId: string | null): Snapshot => ({ name: row.name, locale: row.locale, modules: draftOf(row), asins: asinsOf(row), actorId })
export async function saveVersion(id: string, reason: VersionReason, actorId: string | null) {
  const row = await findDoc(id)
  return prisma.$transaction(tx => keepVersion(tx, id, reason, snapshotOf(row, actorId)))
}
export const readSnapshot = (value: unknown): Snapshot => {
  const s = (value ?? {}) as Partial<Snapshot> & { modules?: Array<{ type: string; payload: unknown }> }
  return { name: s.name ?? '', locale: s.locale ?? '', modules: inAmazonModules(s.modules ?? []).modules, ...(Array.isArray(s.asins) ? { asins: s.asins } : {}), ...(s.amazonAt ? { amazonAt: s.amazonAt } : {}) }
}
export async function listVersions(id: string) {
  await findDoc(id)
  const rows = await prisma.aPlusContentVersion.findMany({ where: { contentId: id }, orderBy: { version: 'desc' }, take: 60 })
  return rows.map(row => { const s = readSnapshot(row.snapshot); return { id: row.id, number: row.version, reason: row.reason as VersionReason, name: s.name, modules: s.modules.length, asins: s.asins?.length ?? null, at: s.amazonAt ?? row.createdAt.toISOString() } })
}
export async function readVersion(id: string, versionId: string) {
  const row = await prisma.aPlusContentVersion.findFirst({ where: { id: versionId, contentId: id } })
  return row ? { id: row.id, number: row.version, reason: row.reason as VersionReason, ...readSnapshot(row.snapshot) } : refuse('This version is not here any more. Reload the page.', 404)
}
/** The version buyers saw last, from the reads of Amazon. */
export async function lastLiveVersion(ids: readonly string[]): Promise<Map<string, { id: string; at: string; snapshot: Snapshot }>> {
  const rows = ids.length ? await prisma.aPlusContentVersion.findMany({ where: { contentId: { in: [...ids] }, reason: 'live' }, orderBy: { version: 'asc' } }) : []
  return new Map(rows.map(row => { const snapshot = readSnapshot(row.snapshot); return [row.contentId, { id: row.id, at: snapshot.amazonAt ?? row.createdAt.toISOString(), snapshot }] }))
}

// ── The draft ───────────────────────────────────────────────────────────────────────────────────────

export interface DraftChange { revision: number; name?: string; modules?: DraftModule[]; asins?: string[]; brand?: string | null }

/** Saves what a person changed. Two windows never overwrite each other: `revision` is the one the person looked at. */
export async function saveDraft(id: string, change: DraftChange, actorId: string | null): Promise<DocRow> {
  const row = await findDoc(id)
  if (await prisma.aplusSend.count({ where: { docId: id, openKey: { not: null } } })) refuse('This document is being sent to Amazon. Wait until it is there.')
  await prisma.$transaction(async tx => {
    const saved = await tx.aPlusContent.updateMany({ where: { id, revision: change.revision }, data: { revision: { increment: 1 }, changedAt: new Date(), changedById: actorId,
      ...(change.name !== undefined ? { name: change.name.trim() || row.name } : {}), ...(change.brand !== undefined ? { brand: change.brand } : {}) } })
    if (!saved.count) refuse('Somebody changed this document in another window. Reload it, then go on.')
    await putParts(tx, id, change)
  })
  return findDoc(id)
}

export interface NewDoc { kind: DocKind; name: string; brand?: string | null; market: string; language?: string; modules?: DraftModule[]; asins?: string[]; masterContentId?: string | null; accountId?: string | null; english?: Record<string, string>; sourceKey?: string; isPattern?: boolean }
/** The document's language at Amazon, with a hyphen (it-IT, en-GB). */
export async function localeOf(market: string, language?: string): Promise<string> {
  const languages = await marketLanguages('AMAZON', market)
  return languageTag(language && languages.includes(normalizeLanguage(language)) ? normalizeLanguage(language) : languages[0], market).replace('_', '-')
}
export async function createDraft(input: NewDoc, actorId: string | null): Promise<DocRow> {
  const id = randomUUID(), locale = await localeOf(input.market, input.language)
  await prisma.$transaction(async tx => {
    if (input.masterContentId && await tx.aPlusContent.count({ where: { ...LIVE_ROW, marketplace: input.market, OR: [{ id: input.masterContentId }, { masterContentId: input.masterContentId }] } }))
      refuse('This document has a version for this country already. Open it.')
    await tx.aPlusContent.create({ data: { id, kind: input.kind, name: input.name.trim().slice(0, 100) || 'Without a name', brand: input.brand?.trim() || null, marketplace: input.market, locale, status: 'DRAFT', changedAt: new Date(), changedById: actorId,
      masterContentId: input.masterContentId ?? null, accountId: input.accountId ?? null, isPattern: !!input.isPattern, ...(input.english ? { english: json(input.english) } : {}), ...(input.sourceKey ? { sourceKey: input.sourceKey } : {}) } })
    await putParts(tx, id, { modules: input.modules ?? [], asins: input.asins ?? [] })
  })
  return (await prisma.aPlusContent.findFirst({ where: { id }, include: withParts }))!
}

export async function restoreVersion(id: string, versionId: string, actorId: string | null): Promise<DocRow> {
  const row = await findDoc(id), version = await prisma.aPlusContentVersion.findFirst({ where: { id: versionId, contentId: id } })
  if (!version) return refuse('This version is not here any more. Reload the page.', 404)
  const old = readSnapshot(version.snapshot)
  await prisma.$transaction(async tx => {
    // What stands there now is kept first: the way back has a way back.
    await keepVersion(tx, id, 'pre_rollback', snapshotOf(row, actorId))
    await tx.aPlusContent.update({ where: { id }, data: { name: old.name || row.name, revision: { increment: 1 }, changedAt: new Date(), changedById: actorId } })
    await putParts(tx, id, { modules: old.modules, ...(old.asins ? { asins: old.asins } : {}) })
  })
  return findDoc(id)
}

/** "Go back to Amazon's version": the draft is thrown away (kept as a version). */
export async function dropDraft(id: string, actorId: string | null): Promise<DocRow> {
  const row = await findDoc(id), document = amazonDocumentOf(row)
  if (!document) return refuse('Amazon has no version of this document yet.')
  await prisma.$transaction(async tx => {
    await keepVersion(tx, id, 'pre_rollback', snapshotOf(row, actorId))
    await tx.aPlusContent.update({ where: { id }, data: { name: document.name || row.name, revision: { increment: 1 }, changedAt: null, changedById: actorId } })
    await putParts(tx, id, { modules: modulesOf(document), asins: amazonAsinsOf(row).map(a => a.asin) })
  })
  return findDoc(id)
}

/** Out of the list, with Undo. Only a draft of Nexus: what Amazon has is taken away at Amazon. */
export async function removeDraft(id: string) {
  const row = await findDoc(id)
  if (row.amazonDocumentId && !row.amazonGoneAt) refuse('Amazon has this document. Nexus cannot delete it there: delete it in Seller Central, then press “Read again”.')
  await prisma.aPlusContent.update({ where: { id }, data: { removedAt: new Date() } })
  return { id }
}
export async function undoRemove(id: string) {
  const back = await prisma.aPlusContent.updateMany({ where: { id, removedAt: { not: null } }, data: { removedAt: null } })
  if (!back.count) refuse(GONE, 404)
  return { id }
}
export async function saveEnglish(id: string, lines: Record<string, string>) {
  const row = await prisma.aPlusContent.findFirst({ where: { id }, select: { english: true } })
  if (row) await prisma.aPlusContent.update({ where: { id }, data: { english: json({ ...((row.english as object) ?? {}), ...lines }) } })
}

// ── Patterns ────────────────────────────────────────────────────────────────────────────────────────

export const listPatterns = async (kind: DocKind) => (await prisma.aPlusContent.findMany({ where: { kind, isPattern: true, removedAt: null }, orderBy: { name: 'asc' }, include: withParts })).map(row => ({ id: row.id, name: row.name, modules: draftOf(row) }))
export async function keepPattern(id: string, name: string, actorId: string | null) {
  const row = await findDoc(id)
  const kept = await createDraft({ kind: row.kind as DocKind, name, brand: row.brand, market: row.marketplace, modules: draftOf(row), isPattern: true }, actorId)
  return { id: kept.id, name: kept.name }
}
export async function removePattern(id: string) {
  const { count } = await prisma.aPlusContent.updateMany({ where: { id, isPattern: true, removedAt: null }, data: { removedAt: new Date() } })
  if (!count) refuse('This pattern is not here any more.', 404)
  return { id }
}

// ── What Amazon says ────────────────────────────────────────────────────────────────────────────────

export interface AmazonAnswer {
  accountId: string; market: string; key: string
  metadata?: AplusMetadata | null
  document?: AplusDocument | null
  /** The whole set, with badges. */
  asins?: readonly AplusAsin[]
  /** The ASIN numbers only (a read without badges). */
  asinSet?: readonly string[]
  /** Amazon's words about it; [] = none. */
  messages?: readonly AplusPlacedMessage[]
  /** The language to file it under when the answer does not name it. */
  locale?: string
}

/** The group a document from Amazon belongs to: the same kind in another country, on mostly the same ASINs, else with the same name. */
async function groupFor(tx: Tx, kind: string, market: string, name: string, asins: readonly string[]): Promise<string | null> {
  const others = await tx.aPlusContent.findMany({ where: { kind, ...LIVE_ROW, marketplace: { not: market } }, include: { asinAttachments: { select: { asin: true } } } })
  const taken = new Set((await tx.aPlusContent.findMany({ where: { kind, ...LIVE_ROW, marketplace: market }, select: { id: true, masterContentId: true } })).map(groupOf))
  const mine = new Set(asins), bare = (text: string) => text.toLowerCase().replace(/(?<![\p{L}])(it|de|fr|es|uk|en|gb|nl|pl|se|be|italy|italia|germany|deutschland|france|spain|españa)(?![\p{L}])/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  let best: { id: string; share: number } | null = null
  for (const other of others) {
    if (taken.has(groupOf(other))) continue
    const theirs = new Set([...other.asinAttachments.map(a => a.asin), ...amazonAsinsOf(other).map(a => a.asin)])
    const share = mine.size && theirs.size ? [...mine].filter(a => theirs.has(a)).length / Math.min(mine.size, theirs.size) : bare(name) && bare(name) === bare(other.name) ? 0.5 : 0
    if (share >= 0.5 && share > (best?.share ?? 0)) best = { id: groupOf(other), share }
  }
  return best?.id ?? null
}

/**
 * Files an answer of Amazon. The only place that writes `status` and the `amazon…` fields. A draft a person changed stays as
 * it is; a document nobody changed follows Amazon. What buyers see is kept as a version (`live`), once for each of Amazon's
 * versions: after a change Amazon does not give the old one back.
 */
export async function keepFromAmazon(answer: AmazonAnswer, at = new Date()): Promise<string | null> {
  const { accountId, market, key, metadata, document } = answer
  if (document && document.contentType !== 'EBC' && document.contentType !== 'BrandStory') return null
  return prisma.$transaction(async tx => {
    const where = { marketplace: market, amazonDocumentId: key }
    const found = await tx.aPlusContent.findFirst({ where: { ...where, accountId }, include: withParts }) ?? await tx.aPlusContent.findFirst({ where: { ...where, accountId: null }, include: withParts })
    if (!found && !document) return null
    const kind = document ? (document.contentType === 'BrandStory' ? 'BRAND_STORY' : 'APLUS') : found!.kind
    const asins = answer.asins?.map((a): AmazonAsin => ({ asin: a.asin, badges: [...a.badgeSet], parent: a.parent, title: a.title, imageUrl: a.imageUrl }))
      ?? answer.asinSet?.map((asin): AmazonAsin => (found ? amazonAsinsOf(found).find(a => a.asin === asin) : undefined) ?? { asin, badges: [], parent: null, title: null, imageUrl: null })
    const updated = metadata?.updateTime ? new Date(metadata.updateTime) : null, updatedAt = updated && !Number.isNaN(updated.getTime()) ? updated : null
    // A row of the old daily copy (no account) that holds modules: a person wrote them there. They stay, as a draft.
    const untouched = !found || (found.changedAt === null && !(found.accountId === null && found.amazonReadAt === null && found.modules.length > 0))
    const name = metadata?.name || document?.name || found?.name || 'Without a name'
    const data = {
      accountId, kind, amazonReadAt: at, amazonGoneAt: null,
      ...(metadata ? { status: metadata.status, amazonBadges: [...metadata.badgeSet], ...(updatedAt ? { amazonUpdatedAt: updatedAt, ...(metadata.status === 'SUBMITTED' ? { submittedAt: updatedAt } : {}) } : {}) } : {}),
      ...(document ? { amazonDocument: json(normalizeAmazonDocument(document)), locale: document.locale.replace('_', '-') || found?.locale || answer.locale || '' } : {}),
      ...(asins ? { amazonAsins: json(asins) } : {}),
      ...(answer.messages ? { amazonMessages: json(answer.messages) } : {}),
      ...(untouched ? { name } : {}),
    }
    let id = found?.id
    if (found) await tx.aPlusContent.update({ where: { id: found.id }, data: { ...data, ...(!untouched && found.changedAt === null ? { changedAt: found.updatedAt } : {}) } })
    else id = (await tx.aPlusContent.create({ data: { ...data, name, marketplace: market, locale: data.locale ?? answer.locale ?? '', amazonDocumentId: key, masterContentId: await groupFor(tx, kind, market, name, asins?.map(a => a.asin) ?? []) }, select: { id: true } })).id
    if (untouched && (document || asins)) await putParts(tx, id!, { ...(document ? { modules: modulesOf(document) } : {}), ...(asins ? { asins: asins.map(a => a.asin) } : {}) })
    // What buyers see now. Amazon says APPROVED for the version it shows.
    const shown = document ?? (found ? amazonDocumentOf(found) : null), live = asins ?? (found ? amazonAsinsOf(found) : [])
    if (metadata?.status === 'APPROVED' && shown && updatedAt && live.some(a => a.badges.includes('CONTENT_PUBLISHED'))) {
      await tx.aPlusContent.update({ where: { id: id! }, data: { publishedAt: updatedAt } })
      const last = await tx.aPlusContentVersion.findFirst({ where: { contentId: id!, reason: 'live' }, orderBy: { version: 'desc' } })
      if (last ? readSnapshot(last.snapshot).amazonAt !== updatedAt.toISOString() : true) await keepVersion(tx, id!, 'live', { name: shown.name || name, locale: shown.locale, modules: modulesOf(shown), asins: live.map(a => a.asin), amazonAt: updatedAt.toISOString() })
    }
    return id!
  }, { timeout: 20_000 })
}

/** After a send: the draft is what Amazon has now. `revision` = the one that was sent; a later change stays a draft. */
export async function draftIsAtAmazon(id: string, revision: number, key: string, accountId: string) {
  await prisma.aPlusContent.updateMany({ where: { id }, data: { amazonDocumentId: key, accountId } })
  await prisma.aPlusContent.updateMany({ where: { id, revision }, data: { changedAt: null } })
}
/** Documents Amazon's full list no longer holds. */
export async function markGone(accountId: string, market: string, keys: ReadonlySet<string>, at = new Date()) {
  const rows = await prisma.aPlusContent.findMany({ where: { accountId, marketplace: market, amazonDocumentId: { not: null }, amazonGoneAt: null, amazonReadAt: { not: null } }, select: { id: true, amazonDocumentId: true } })
  const gone = rows.filter(row => !keys.has(row.amazonDocumentId!)).map(row => row.id)
  if (gone.length) await prisma.aPlusContent.updateMany({ where: { id: { in: gone } }, data: { amazonGoneAt: at } })
  return gone.length
}
/** The same content as Amazon has? Then a change and its way back leave no draft. */
export const sameAsAmazon = (row: DocRow, document: AplusDocument) => { const theirs = amazonDocumentOf(row); return !!theirs && documentHash(theirs) === documentHash(document) }

// ── The old tables ──────────────────────────────────────────────────────────────────────────────────

export interface OldRowsReport { stories: number; storiesBefore: number; repaired: number; unreadable: Array<{ name: string; reason: string }> }

/**
 * The drafts of the old pages, once: a BrandStory row becomes a row here (`sourceKey` STORY:<id>, so a second run takes
 * nothing), a market written "AMAZON_IT" becomes "IT", and an Amazon number that the old "Submit" made up goes away with its
 * "Submitted". The old rows stay where they are.
 */
export async function bringOldRowsIn(): Promise<OldRowsReport> {
  const report: OldRowsReport = { stories: 0, storiesBefore: 0, repaired: 0, unreadable: [] }
  const named = await prisma.aPlusContent.findMany({ where: { marketplace: { startsWith: 'AMAZON_' } }, select: { id: true, marketplace: true } })
  for (const row of named) await prisma.aPlusContent.update({ where: { id: row.id }, data: { marketplace: row.marketplace.slice(7) } })
  const invented = await prisma.aPlusContent.updateMany({ where: { amazonReadAt: null, submissionPayload: { path: ['sandbox'], equals: true } }, data: { status: 'DRAFT', amazonDocumentId: null, submittedAt: null, submissionPayload: { sandboxRemoved: true } } })
  report.repaired = named.length + invented.count
  const stories = await prisma.brandStory.findMany({ include: { modules: { orderBy: { position: 'asc' } } }, orderBy: { createdAt: 'asc' } })
  const taken = new Set((stories.length ? await prisma.aPlusContent.findMany({ where: { sourceKey: { in: stories.map(s => `STORY:${s.id}`) } }, select: { sourceKey: true } }) : []).map(r => r.sourceKey))
  const made = new Map<string, string>()
  for (const story of stories.sort((a, b) => Number(!!a.masterStoryId) - Number(!!b.masterStoryId))) {
    const sourceKey = `STORY:${story.id}`
    if (taken.has(sourceKey)) { report.storiesBefore++; continue }
    const { modules, lost } = inAmazonModules(story.modules)
    try {
      const row = await createDraft({ kind: 'BRAND_STORY', name: story.name, brand: story.brand, market: story.marketplace.replace(/^AMAZON_/, ''), language: story.locale, modules, sourceKey, masterContentId: story.masterStoryId ? made.get(story.masterStoryId) ?? null : null }, null)
      made.set(story.id, row.id); report.stories++
      for (const reason of lost) report.unreadable.push({ name: story.name, reason })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') { report.storiesBefore++; continue }
      report.unreadable.push({ name: story.name, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return report
}
/** Is there anything of the old pages to bring in? Two small counts, asked with every list. */
export async function oldRowsWait(): Promise<boolean> {
  const [named, stories, copied, invented] = await Promise.all([
    prisma.aPlusContent.count({ where: { marketplace: { startsWith: 'AMAZON_' } } }), prisma.brandStory.count(), prisma.aPlusContent.count({ where: { sourceKey: { startsWith: 'STORY:' } } }),
    prisma.aPlusContent.count({ where: { amazonReadAt: null, submissionPayload: { path: ['sandbox'], equals: true } } }),
  ])
  return named > 0 || invented > 0 || stories > copied
}
export { hasOldModules }
