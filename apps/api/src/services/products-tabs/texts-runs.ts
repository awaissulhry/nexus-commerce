/**
 * Products › AI texts, steps 2 and 3. A run is one press of "Write 72 texts"; a draft is the texts of one product at one place.
 *
 *   write   one request to the model for each draft. The page asks for the next one itself, three at once, so nothing goes on
 *           when nobody looks, and a closed page can be opened again later. Each draft is claimed first: never written twice
 *   read    the old text and the new one side by side, both with an English line; claims without a fact are named (`claims.ts`)
 *   take    writes the chosen texts into Nexus, as the listing's own text at this place. NOTHING is sent to a channel: buyers
 *           see it after a person publishes. Undo puts the rows back exactly as they were
 *
 * Drafts live 30 days (`KEEP_DAYS`), then they are deleted with their run (`deleteOldDrafts`, a nightly job).
 */
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { ask, block, brandWords, contentAiProblem, DATA, languageName } from '../content/content-ai.js'
import { convertCentsToEur } from '../fx-rate.service.js'
import { effectiveGlossary } from '../ai/terminology.service.js'
import { deleteTouchedDrafts } from './draft-rows.js'
import { rebuildOnce } from './readiness-once.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import type { Actor } from '../pim/family-moves.service.js'
import { writeContent } from '../pim/content-write.js'
import { applyProductBulkEdits } from '../products/bulk-edit.service.js'
import { inDatabaseTransaction } from '../../lib/database-context.js'
import { logger } from '../../utils/logger.js'
import { claimsIn, type Claim } from './claims.js'
import { FIELD_OF, kindsOf, LIMITS, placesOf, readSpots, TEXT_KINDS, type Place, type Spot, type TextKind } from './places.js'
import { AT_ONCE, contentRows, factsOf, forgetTexts, listingAt, speakersAt, standingOf, unitStanding, type Fact } from './texts-read.js'
import { coloursOf, readUnits, type Unit } from './units.js'

export const KEEP_DAYS = 30
export const MAX_DRAFTS = 400
const LEASE_MS = 3 * 60_000

export class TextsError extends Error { constructor(message: string, readonly statusCode = 409, readonly claims: Array<Claim & { kind: TextKind }> = []) { super(message) } }

export interface DraftText { old: string; oldEnglish: string; text: string; english: string }
type Texts = Partial<Record<TextKind, DraftText>>
export interface DraftView {
  id: string; productId: string; name: string; colours: string; photo: string | null
  place: string; channel: string; market: string; language: string; languageName: string
  kinds: TextKind[]; state: string; problem: string | null; texts: Texts; facts: Fact[]; claims: Array<Claim & { kind: TextKind }>
  limits: Partial<Record<TextKind, { max: number; unit: string }>>
  taken: number; left: number; canUndo: boolean
  /** Amazon: each size has a page of its own; its colour and size stand after the title. */
  pages: number
}
export interface RunView { id: string; kinds: TextKind[]; at: string; keptUntil: string; /** Euro cents; null = no rate for the dollar. */ costCents: number | null; seconds: number; drafts: DraftView[] }

const spotKey = (d: { channel: string; marketplace: string }) => `${d.channel}:${d.marketplace}`
type Row = Prisma.AiTextDraftGetPayload<object>

async function placeOf(d: Pick<Row, 'channel' | 'marketplace' | 'language'>): Promise<{ place: Place; spot: Spot }> {
  const spots = await readSpots(), spot = spots.find((s) => s.key === spotKey(d)), place = spot && placesOf([spot]).find((p) => p.language === d.language)
  if (!spot || !place) throw new TextsError('This place is not connected any more.')
  return { spot, place }
}
async function avoidWords(brand: string | null, language: string): Promise<string[]> {
  const rows = await prisma.terminologyPreference.findMany({ where: { language, OR: [{ brand: null }, ...(brand ? [{ brand }] : [])] } })
  return [...new Set(effectiveGlossary(rows, brand).flatMap((r) => r.avoid))]
}
export async function claimsOf(unit: Unit, language: string, texts: Partial<Record<TextKind, string>>): Promise<Array<Claim & { kind: TextKind }>> {
  const [{ said }, avoid] = await Promise.all([factsOf(unit), avoidWords(unit.brand, language)])
  return TEXT_KINDS.flatMap((kind) => (texts[kind] ? claimsIn(texts[kind]!, said, avoid).map((c) => ({ ...c, kind })) : []))
}
const newTexts = (texts: Texts) => Object.fromEntries(Object.entries(texts).map(([k, t]) => [k, t!.text])) as Partial<Record<TextKind, string>>

async function viewOf(rows: readonly Row[]): Promise<DraftView[]> {
  const units = new Map((await readUnits({ ids: rows.map((r) => r.productId) })).map((u) => [u.id, u]))
  const said = new Map<string, string>(), avoid = new Map<string, string[]>()
  const out: DraftView[] = []
  for (const d of rows) {
    const unit = units.get(d.productId), texts = (d.texts ?? {}) as Texts
    let claims: DraftView['claims'] = []
    if (unit && d.state === 'READY') {
      if (!said.has(unit.id)) said.set(unit.id, (await factsOf(unit)).said)
      const key = `${unit.brand ?? ''}|${d.language}`
      if (!avoid.has(key)) avoid.set(key, await avoidWords(unit.brand, d.language))
      claims = TEXT_KINDS.flatMap((kind) => (texts[kind]?.text ? claimsIn(texts[kind]!.text, said.get(unit.id)!, avoid.get(key)!).map((c) => ({ ...c, kind })) : []))
    }
    out.push({
      id: d.id, productId: d.productId, name: unit?.name ?? 'A deleted product', colours: unit ? coloursOf(unit).map((c) => c.name).filter(Boolean).join(', ') : '', photo: unit?.photo ?? null,
      place: `${spotKey(d)}:${d.language}`, channel: d.channel, market: d.marketplace, language: d.language, languageName: languageName(d.language), kinds: d.kinds as TextKind[],
      state: d.state === 'WRITING' && d.leaseUntil && d.leaseUntil < new Date() ? 'WAITS' : d.state, problem: d.problem, texts, facts: (d.facts ?? []) as unknown as Fact[], claims, limits: LIMITS[d.channel] ?? {},
      taken: d.takenCount, left: d.leftCount, canUndo: d.state === 'TAKEN' && !!d.undo, pages: d.channel === 'AMAZON' && unit ? unit.sizes.length : 1,
    })
  }
  return out
}

/** One press of "Write 72 texts". Nothing is written by a model yet: the drafts only wait. */
export async function startRun(input: { requestKey: string; cells: Array<{ productId: string; place: string }>; kinds: TextKind[]; mode: 'EMPTY' | 'NEXT_TO'; actor: Actor }): Promise<{ id: string }> {
  const problem = await contentAiProblem('listing-content')
  if (problem) throw new TextsError(problem)
  if (!input.requestKey || !input.cells.length || !input.kinds.length) throw new TextsError('Mark a place and tick what to write.', 400)
  if (input.cells.length > MAX_DRAFTS) throw new TextsError(`At most ${MAX_DRAFTS} places at once. Take some marks off.`, 400)
  const again = await prisma.aiTextRun.findUnique({ where: { workspace_requestKey: workspaceKey({ requestKey: input.requestKey }) }, select: { id: true } })
  if (again) return again
  const [spots, units] = await Promise.all([readSpots(), readUnits({ ids: input.cells.map((c) => c.productId) })])
  const places = new Map(placesOf(spots).map((p) => [p.key, p])), unitOf = new Map(units.map((u) => [u.id, u]))
  const rows = await contentRows([...new Set(units.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)]))])
  const drafts = input.cells.flatMap((c): Array<Omit<Prisma.AiTextDraftCreateManyRunInput, 'position'>> => {
    const place = places.get(c.place), unit = unitOf.get(c.productId)
    if (!place || !unit?.name.trim()) return []
    const now = unitStanding(unit, place, rows, spots.find((s) => s.key === `${place.channel}:${place.market}`)!.languages)
    const kinds = kindsOf(place.channel).filter((k) => input.kinds.includes(k) && (input.mode === 'NEXT_TO' || now[k].missing))
    return kinds.length ? [{ productId: unit.id, channel: place.channel, marketplace: place.market, accountId: place.accountId, language: place.language, kinds }] : []
  })
  if (!drafts.length) throw new TextsError('Nothing is empty there any more. Choose “Write a new one next to it” to get new texts.')
  const order = [...new Set(input.cells.map((c) => c.productId))]
  drafts.sort((a, b) => order.indexOf(a.productId) - order.indexOf(b.productId))
  return prisma.aiTextRun.create({
    data: { requestKey: input.requestKey, kinds: input.kinds, mode: input.mode, createdById: input.actor.id, createdByName: input.actor.name, expiresAt: new Date(Date.now() + KEEP_DAYS * 86_400_000), drafts: { createMany: { data: drafts.map((d, position) => ({ ...d, position })) } } },
    select: { id: true },
  })
}

export async function readRun(id: string): Promise<RunView> {
  const run = await prisma.aiTextRun.findFirst({ where: { id, expiresAt: { gt: new Date() } }, include: { drafts: { orderBy: { position: 'asc' } } } })
  if (!run) throw new TextsError('These texts are not kept any more.', 404)
  const usd = run.drafts.reduce((n, d) => n + Number(d.costUsd ?? 0), 0), costCents = await convertCentsToEur(prisma as never, 'USD', Math.ceil(usd * 100)).catch(() => null)
  return { id: run.id, kinds: run.kinds as TextKind[], at: run.createdAt.toISOString(), keptUntil: run.expiresAt.toISOString(), costCents, seconds: Math.round(run.drafts.reduce((n, d) => n + (d.seconds ?? 0), 0) / AT_ONCE), drafts: await viewOf(run.drafts) }
}
async function draftRow(id: string): Promise<Row> {
  const row = await prisma.aiTextDraft.findFirst({ where: { id } })
  if (!row) throw new TextsError('These texts are not kept any more.', 404)
  return row
}
const oneView = async (id: string) => (await viewOf([await draftRow(id)]))[0]
async function unitOfDraft(d: Row): Promise<Unit> {
  const direct = (await readUnits({ ids: [d.productId] })).find((u) => u.id === d.productId)
  // A group of loose sizes is known by its first one: the others are found again in the whole list.
  const unit = direct?.kind === 'loose' ? (await readUnits()).find((u) => u.id === d.productId || u.sizes.some((s) => s.id === d.productId)) : direct
  if (!unit) throw new TextsError('This product is not here any more.', 404)
  return unit
}

const HOW: Record<TextKind, (channel: string) => string> = {
  title: (c) => `"title": the title, at most ${LIMITS[c].title!.max} letters. First what it is and the model, then what a buyer looks for.${c === 'AMAZON' ? ' No size and no colour of one size: Nexus adds them for each size.' : ''}`,
  bullets: () => '"bullets": five bullets, each at most 190 letters: one word in capitals, a colon, then one plain sentence.',
  text: (c) => `"text": the description, 60 to 160 words, at most ${LIMITS[c].text!.max} letters, in short paragraphs without HTML.`,
  words: (c) => (c === 'ETSY' ? '"words": up to 13 tags, each at most 20 letters.' : '"words": search words that are not in the title, small letters, no commas, no brand, at most 240 bytes together.'),
}
const clean = (value: unknown) => (typeof value === 'string' ? value.replace(/\r/g, '').trim() : '')
/** Cuts at a whole word; a list at a whole entry. A model that writes too much must not lose the whole answer. */
export function fits(kind: TextKind, channel: string, value: string): string {
  const limit = LIMITS[channel]?.[kind]
  if (!limit) return value
  const size = (t: string) => (limit.unit === 'bytes' ? Buffer.byteLength(t) : t.length)
  if (limit.unit === 'tags') return value.split(',').map((t) => t.trim()).filter((t) => t && t.length <= 20).slice(0, limit.max).join(', ')
  if (size(value) <= limit.max) return value
  const by = kind === 'bullets' ? '\n' : ' ', parts = value.split(by)
  while (parts.length > 1 && size(parts.join(by)) > limit.max) parts.pop()
  return parts.join(by).slice(0, limit.max)
}

/** Writes one draft. `wish`: what the person wants changed ("shorter, more about the fit"); `now`: the texts as they stand on the page. */
export async function writeDraft(id: string, input: { wish?: string; now?: Partial<Record<TextKind, string>> } = {}): Promise<DraftView> {
  const token = randomUUID(), at = new Date()
  const claimed = await prisma.aiTextDraft.updateMany({
    where: { id, OR: input.wish !== undefined ? [{ state: { in: ['READY', 'FAILED', 'LEFT'] } }] : [{ state: { in: ['WAITS', 'FAILED'] } }, { state: 'WRITING', leaseUntil: { lt: at } }] },
    data: { state: 'WRITING', leaseToken: token, leaseUntil: new Date(at.getTime() + LEASE_MS), problem: null },
  })
  if (!claimed.count) return oneView(id)
  const d = await draftRow(id), free = (state: string, data: Prisma.AiTextDraftUpdateManyMutationInput = {}) => prisma.aiTextDraft.updateMany({ where: { id, leaseToken: token }, data: { state, leaseToken: null, leaseUntil: null, ...data } })
  let cost = 0
  try {
    const { place, spot } = await placeOf(d), unit = await unitOfDraft(d), kinds = d.kinds as TextKind[]
    const rows = await contentRows([unit.id, ...unit.sizes.map((s) => s.id)]), standing = unitStanding(unit, place, rows, spot.languages)
    const [{ facts }, voice, avoid] = await Promise.all([factsOf(unit), brandWords(unit.brand, place.language), avoidWords(unit.brand, place.language)])
    const old = Object.fromEntries(kinds.filter((k) => standing[k].text).map((k) => [k, standing[k].text.slice(0, 3_000)])), language = languageName(place.language)
    const prompt = [
      `Write the texts of one product for ${spot.name} in ${language}, as a native copywriter who knows what buyers there search for. ${DATA}`,
      'Use ONLY the facts in the data. A number, a norm, a material, a certificate, a protection or a use that is not there must not be in the text. When a fact is missing, leave it out. No praise like "best", no price, no link, no emoji.',
      voice, avoid.length ? `Never write: ${avoid.slice(0, 80).map((w) => `"${w}"`).join(', ')}.` : '',
      `Write:\n${kinds.map((k) => `- ${HOW[k](place.channel)}`).join('\n')}`,
      input.wish ? `The person read the last version and wants this change: "${input.wish.slice(0, 300).replace(/"/g, "'")}". Keep what is good, change what they ask.` : '',
      `Answer with JSON: {${kinds.map((k) => `"${k}": {"text": ${k === 'bullets' ? '["…"]' : '"…"'}, "english": "the same in simple English"}`).join(', ')}${Object.keys(old).length ? `, "old": {${Object.keys(old).map((k) => `"${k}": "the old text in simple English"`).join(', ')}}` : ''}, "used": ["the keys of the facts you used"]}`,
      block({ product: unit.name, facts, ...(Object.keys(old).length ? { oldTexts: old } : {}), ...(input.wish && input.now ? { lastVersion: input.now } : {}) }),
    ].filter(Boolean).join('\n\n')
    const answer = await ask('listing-content', { type: 'AiTextDraft', id }, prompt, 6_000, (o) => {
      const texts: Texts = {}, oldEnglish = (o.old ?? {}) as Record<string, unknown>
      for (const kind of kinds) {
        const entry = (o[kind] ?? {}) as { text?: unknown; english?: unknown }
        const text = Array.isArray(entry.text) ? entry.text.map(clean).filter(Boolean).join(kind === 'bullets' ? '\n' : ', ') : clean(entry.text)
        if (!text) return null
        texts[kind] = { old: standing[kind].text, oldEnglish: clean(oldEnglish[kind]), text: fits(kind, place.channel, text), english: Array.isArray(entry.english) ? entry.english.map(clean).filter(Boolean).join(' · ') : clean(entry.english) }
      }
      const used = Array.isArray(o.used) ? o.used.filter((k): k is string => typeof k === 'string') : []
      return { texts, used: facts.filter((f) => used.includes(f.key)) }
    }, (usd) => { cost += usd })
    await free('READY', { texts: answer.texts as Prisma.InputJsonValue, facts: answer.used as unknown as Prisma.InputJsonValue, writtenAt: new Date(), seconds: (d.seconds ?? 0) + Math.round((Date.now() - at.getTime()) / 1000), costUsd: Number(d.costUsd ?? 0) + cost })
  } catch (error) {
    const words = error instanceof Error && 'statusCode' in error ? error.message : 'Nexus could not write this one.'
    if (!(error instanceof Error && 'statusCode' in error)) logger.error('ai-texts: a draft failed', { draftId: id, error: error instanceof Error ? error.message : String(error) })
    // A text that was there before "Write again" stays there.
    await free(d.texts ? 'READY' : 'FAILED', { problem: words, costUsd: Number(d.costUsd ?? 0) + cost })
  }
  return oneView(id)
}

/** The claims in the texts as the person changed them. */
export async function checkDraft(id: string, texts: Partial<Record<TextKind, string>>): Promise<{ claims: DraftView['claims'] }> {
  const d = await draftRow(id)
  return { claims: await claimsOf(await unitOfDraft(d), d.language, texts) }
}

/** "It is true: add the fact": it goes into the features of the product, in the shop's own language, with Undo. */
export async function addFact(id: string, claimId: string, word: string, actor: Actor & { ip?: string | null }): Promise<{ fact: string; undo: { productId: string; features: unknown } }> {
  const d = await draftRow(id), unit = await unitOfDraft(d), found = (await claimsOf(unit, d.language, { text: word })).find((c) => c.id === claimId)
  if (!found?.fact) throw new TextsError('This word cannot become a fact.', 400)
  const product = await prisma.product.findUniqueOrThrow({ where: { id: unit.id }, select: { categoryAttributes: true } })
  const now = (product.categoryAttributes as { features?: unknown } | null)?.features, list = Array.isArray(now) ? now.map(String) : typeof now === 'string' && now ? [now] : []
  await setFeatures(unit.id, [...list, found.fact], actor)
  return { fact: found.fact, undo: { productId: unit.id, features: now ?? null } }
}
/** Through the one door of product facts; a kind of product that has no field for features gets them all the same: the AI and the studio read them there. */
export async function setFeatures(productId: string, features: unknown, actor: Actor & { ip?: string | null }): Promise<void> {
  const answer = await applyProductBulkEdits({ changes: [{ id: productId, field: 'attr_features', value: features as never }] }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, logger }).catch((error: { statusCode?: number }) => { if (error?.statusCode === 400) return { errors: [error] }; throw error })
  if (answer.errors?.length) {
    await prisma.$transaction(async (tx) => {
      const before = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, select: { categoryAttributes: true } })
      if (!before) throw new TextsError('This product is not here any more.', 404)
      const { features: was, ...rest } = (before.categoryAttributes ?? {}) as Record<string, unknown>
      await tx.product.update({ where: { id: productId }, data: { categoryAttributes: (features === null ? rest : { ...rest, features }) as Prisma.InputJsonValue, version: { increment: 1 } } })
      await tx.auditLog.create({ data: { entityType: 'Product', entityId: productId, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: { features: was ?? null } as never, after: { features } as never, metadata: { reason: 'ai-texts:fact' } } })
    })
  }
  forgetTexts()
}

const stored = (kind: TextKind, channel: string, text: string): unknown => (kind === 'bullets' ? text.split('\n').map((t) => t.trim()).filter(Boolean) : kind === 'words' ? (channel === 'ETSY' ? text.split(',') : text.split(/[\s,]+/)).map((t) => t.trim()).filter(Boolean) : text)
/** On Amazon every size has its own page, and its title says which one it is. */
export function titleOfSize(title: string, size: { colour: string | null; size: string | null }, max: number): string {
  const more = [size.colour, size.size].filter((w): w is string => !!w && !new RegExp(`(?<![\\p{L}\\d])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(title))
  const long = more.length ? `${title}, ${more.join(', ')}` : title
  return long.length <= max ? long : title
}

interface UndoRow { listingId: string; productId: string; language: string; before: Record<string, unknown> | null; version: number }
interface TakeUndo { rows: UndoRow[]; drafts: string[] }
const KEEP = ['name', 'description', 'bulletPoints', 'keywords', 'attributes', 'follows', 'source', 'reviewedAt'] as const

/**
 * "Take over": the chosen texts become the own texts of this place in Nexus. A size that has another text of its own keeps it.
 * A claim that nobody decided about stops all of it.
 */
export async function takeDraft(id: string, input: TakeInput): Promise<{ taken: number; kept: number; pages: number; ownStay: number }> {
  const d = await draftRow(id)
  return rebuildOnce(d.productId, { channel: d.channel, market: d.marketplace, accountId: d.accountId }, () => take(id, input))
}
interface TakeInput { take: Partial<Record<TextKind, 'old' | 'new'>>; texts: Partial<Record<TextKind, string>>; keep?: string[]; actor: Actor & { ip?: string | null } }
async function take(id: string, input: TakeInput): Promise<{ taken: number; kept: number; pages: number; ownStay: number }> {
  const d = await draftRow(id)
  if (d.state !== 'READY') throw new TextsError(d.state === 'TAKEN' ? 'These texts are taken over already.' : 'These texts are not ready.')
  const { place, spot } = await placeOf(d), unit = await unitOfDraft(d), was = (d.texts ?? {}) as Texts
  const kinds = (d.kinds as TextKind[]).filter((k) => input.take[k] === 'new'), texts = Object.fromEntries(kinds.map((k) => [k, clean(input.texts[k] ?? was[k]?.text)])) as Record<TextKind, string>
  const empty = kinds.find((k) => !texts[k])
  if (empty) throw new TextsError('A text is empty. Write something, or leave it as it was.', 400)
  for (const k of kinds) if (fits(k, place.channel, texts[k]) !== texts[k]) throw new TextsError(`One text is too long for ${spot.name}. Make it shorter first.`, 400)
  const claims = (await claimsOf(unit, d.language, texts)).filter((c) => !(c.why === 'BRAND' && input.keep?.includes(c.word)))
  if (claims.length) throw new TextsError(`First look at the word “${claims[0].word}”.`, 409, claims)
  const undo: TakeUndo = { rows: [], drafts: [] }
  let pages = 0, ownStay = 0
  if (kinds.length) {
    let rows = await contentRows([unit.id, ...unit.sizes.map((s) => s.id)])
    const roots = unit.kind === 'family' ? [unit.id] : place.channel === 'AMAZON' ? unit.sizes.map((s) => s.id) : [unit.sizes[0].id]
    if (!roots.some((r) => listingAt(rows, r, place)) && !unit.sizes.some((s) => listingAt(rows, s.id, place))) {
      // Not listed there yet: the text lives in a draft of the listing, as in the studio. A draft is never sent by itself.
      const made = await ensureDraftListingsInTransaction({ channel: place.channel, market: place.market, accountId: place.accountId, productIds: roots, family: true })
      undo.drafts = made.filter((m) => m.created).map((m) => m.id)
      rows = await contentRows([unit.id, ...unit.sizes.map((s) => s.id)])
    }
    const speakers = speakersAt(unit, place, rows), family = unit.kind === 'family' ? standingOf(rows, unit.id, place, spot.languages) : null
    const pagesNow = speakers.filter((id) => id !== unit.id || unit.kind === 'loose').map((id) => standingOf(rows, id, place, spot.languages))
    for (const productId of speakers) {
      const listing = listingAt(rows, productId, place)
      if (!listing) continue
      const now = standingOf(rows, productId, place, spot.languages), size = unit.sizes.find((s) => s.id === productId) ?? null
      // Its own words stay: only an empty text, the family's text, or a text that two sizes and more share is replaced.
      const mine = kinds.filter((k) => now[k].missing || pagesNow.length === 1 || productId === unit.id || now[k].text === family?.[k].text || pagesNow.filter((p) => p[k].text === now[k].text).length > 1)
      if (mine.length < kinds.length) ownStay++
      if (!mine.length) continue
      const prior = listing.translations.find((t) => t.language === place.language) ?? null
      const values = Object.fromEntries(mine.map((k) => [FIELD_OF[k], stored(k, place.channel, k === 'title' && place.channel === 'AMAZON' && size ? titleOfSize(texts.title, size, LIMITS.AMAZON.title!.max) : texts[k])]))
      const saved = await writeContent({ productId, address: { tier: 'pin', language: place.language, coordinate: { channel: place.channel, market: place.market, ...(listing.channelConnectionId ? { accountId: listing.channelConnectionId } : {}) } }, values, label: 'This text', userId: input.actor.id, ip: input.actor.ip ?? undefined, state: 'reviewed', reason: 'ai-texts' })
      undo.rows.push({ listingId: listing.id, productId, language: place.language, before: prior ? Object.fromEntries(KEEP.map((k) => [k, prior[k as keyof typeof prior] ?? null])) : null, version: (saved as { version: number }).version })
      if (productId !== unit.id || place.channel !== 'AMAZON') pages++
    }
  }
  const left = d.kinds.length - kinds.length
  await prisma.aiTextDraft.updateMany({ where: { id, state: 'READY' }, data: { state: kinds.length ? 'TAKEN' : 'LEFT', takenCount: kinds.length, leftCount: left, answeredAt: new Date(), answeredById: input.actor.id, undo: kinds.length ? (undo as unknown as Prisma.InputJsonValue) : undefined, texts: Object.fromEntries((d.kinds as TextKind[]).map((k) => [k, { ...was[k], ...(texts[k] ? { text: texts[k] } : {}) }])) as Prisma.InputJsonValue } })
  forgetTexts()
  return { taken: kinds.length, kept: left, pages, ownStay }
}
export async function leaveDraft(id: string, actor: Actor): Promise<void> {
  const d = await draftRow(id)
  if (d.state === 'TAKEN') throw new TextsError('These texts are taken over already. Use Undo.')
  await prisma.aiTextDraft.updateMany({ where: { id, state: { not: 'TAKEN' } }, data: { state: 'LEFT', takenCount: 0, leftCount: d.kinds.length, answeredAt: new Date(), answeredById: actor.id, leaseToken: null, leaseUntil: null } })
}

/** Undo of "Take over" and of "Leave all as it is": the rows are what they were, and the texts wait again. A row that a person changed since stays. */
export async function undoDraft(id: string, actor: Actor & { ip?: string | null }): Promise<{ stays: number }> {
  const d = await draftRow(id)
  if (d.state !== 'TAKEN' && d.state !== 'LEFT') throw new TextsError('It is taken back already.')
  const undo = (d.undo ?? { rows: [], drafts: [] }) as unknown as TakeUndo, stays = await rebuildOnce(d.productId, { channel: d.channel, market: d.marketplace, accountId: d.accountId }, () => putBack(undo, actor))
  await prisma.aiTextDraft.update({ where: { id }, data: { state: d.texts ? 'READY' : 'WAITS', takenCount: 0, leftCount: 0, answeredAt: null, answeredById: null, undo: Prisma.DbNull } })
  forgetTexts()
  return { stays }
}
async function putBack(undo: TakeUndo, actor: Actor & { ip?: string | null }): Promise<number> {
  let stays = 0
  for (const row of undo.rows) {
    const done = await inDatabaseTransaction(prisma, async () => {
      const now = await prisma.channelListingTranslation.findFirst({ where: { channelListingId: row.listingId, language: row.language } })
      if (!now || now.version !== row.version) return false
      if (row.before) await prisma.channelListingTranslation.update({ where: { id: now.id }, data: { ...row.before, reviewedAt: row.before.reviewedAt ? new Date(String(row.before.reviewedAt)) : null, version: { increment: 1 } } as never })
      else await prisma.channelListingTranslation.delete({ where: { id: now.id } })
      await prisma.channelListing.update({ where: { id: row.listingId }, data: { version: { increment: 1 } } })
      await prisma.auditLog.create({ data: { entityType: 'ChannelListing', entityId: row.listingId, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: {}, after: (row.before ?? {}) as never, metadata: { layer: 'pin', language: row.language, reason: 'ai-texts:undo' } } })
      return true
    })
    if (!done) stays++
  }
  if (undo.drafts.length && !stays) await deleteTouchedDrafts(undo.drafts)
  return stays
}

/** 30 days after they were asked for, drafts are deleted. */
export async function deleteOldDrafts(): Promise<number> { return (await prisma.aiTextRun.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count }
