/**
 * The tabs of Products and Listings (24 December 2026): Families · Not finished · AI texts · Not listed yet · Ready per market.
 * Every route asks one service of `services/products-tabs`; none calls a channel, none queues something for one. The page's
 * own Publish window sends, after its own last question. Contract: the plans project, `products-tabs-api.md`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { doFamilyMoves, FamilyMovesError, undoFamilyMoves, type FamilyMove, type NewFamily } from '../services/pim/family-moves.service.js'
import { ProductRelationshipError } from '../services/pim/product-relationship.service.js'
import { WorkspaceScopeError } from '../services/pim/workspace-destination.js'
import { FEATURES } from '@nexus/shared/permissions'
import { assertRequestPermission } from '../lib/auth/request-permission.js'
import { permissionCheckerFor } from './studio-matrix.routes.js'
import { seesMoney } from '../lib/auth/sees-money.js'
import { FACTS, unfinishedPage, type FactId } from '../services/products-tabs/facts-read.js'
import { FactError, saveFact, undoFact, type FactUndo } from '../services/products-tabs/facts-write.js'
import { TEXT_KINDS, type TextKind } from '../services/products-tabs/places.js'
import { tabCounts } from '../services/products-tabs/counts.js'
import { aiFactsAsk, aiFactsLook, aiFactsSave, aiFactsUndo, aiKindSave } from '../services/products-tabs/ai-facts.js'
import { copyManyPlan, copyManyStart } from '../services/products-tabs/copy-many.js'
import { copyDo, CopyError, copyPlan, copyUndo, proposeWords, type CopyUndo, type CopyWrite, type WordAsk } from '../services/products-tabs/copy-markets.js'
import { REPAIR_KINDS, repairDo, RepairError, repairPlan, repairUndo, type RepairKind } from '../services/products-tabs/ebay-repairs.js'
import { marketsOf } from '../services/products-tabs/markets.js'
import { missingPage, sayNeverHere } from '../services/products-tabs/missing.js'
import { findCategories, readReady, ReadyError, saveReady, undoReady, type ReadyUndo } from '../services/products-tabs/ready.js'
import { textsPage } from '../services/products-tabs/texts-read.js'
import { addFact, checkDraft, leaveDraft, readRun, setFeatures, startRun, takeDraft, TextsError, undoDraft, writeDraft } from '../services/products-tabs/texts-runs.js'
import { familiesDone, familiesPage, sayNotAFamily, takeBackNotAFamily } from '../services/products-tabs/families-read.js'

const actor = (request: FastifyRequest) => ({ id: request.authUser?.id ?? null, name: request.authUser?.displayName || request.authUser?.email || null })
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const texts = (value: unknown, max = 1000) => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && !!v.trim()))].slice(0, max) : [])
const body = (request: FastifyRequest) => (request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>

/** What a person can be told goes out as one sentence; everything else is a fault and stays one. */
function answer(reply: FastifyReply, error: unknown) {
  if (error instanceof FactError) return reply.code(error.statusCode).send({ error: error.message, rows: error.rows })
  if (error instanceof TextsError) return reply.code(error.statusCode).send({ error: error.message, claims: error.claims })
  if (error instanceof FamilyMovesError) return reply.code(error.statusCode).send({ error: error.message, problems: error.problems })
  if (error instanceof ProductRelationshipError || error instanceof WorkspaceScopeError || error instanceof ReadyError || error instanceof CopyError || error instanceof RepairError) return reply.code(error.statusCode).send({ error: error.message })
  throw error
}

function movesOf(value: unknown): FamilyMove[] {
  return (Array.isArray(value) ? value : []).map((raw): FamilyMove => {
    const m = (raw ?? {}) as Record<string, unknown>
    if (!text(m.productId) || (m.kind !== 'IN' && m.kind !== 'OUT') || (m.kind === 'IN' && !text(m.to))) throw new FamilyMovesError('A change names no product or no family.', [], 400)
    return { productId: text(m.productId), kind: m.kind, to: text(m.to) || undefined, seenParentId: text(m.seenParentId) || null, colour: text(m.colour).slice(0, 80) || null, size: text(m.size).slice(0, 40) || null }
  })
}
const makesOf = (value: unknown): NewFamily[] => (Array.isArray(value) ? value : []).map((raw) => { const m = (raw ?? {}) as Record<string, unknown>; return { key: text(m.key), sku: text(m.sku).slice(0, 60), name: text(m.name).slice(0, 300) } })

const kindsOf = (value: unknown): TextKind[] => TEXT_KINDS.filter((k) => Array.isArray(value) && value.includes(k))
/** The texts of a page, by kind. */
const textsOf = (value: unknown): Partial<Record<TextKind, string>> => Object.fromEntries(Object.entries((value ?? {}) as Record<string, unknown>).filter((e): e is [TextKind, string] => TEXT_KINDS.includes(e[0] as TextKind) && typeof e[1] === 'string').map(([k, v]) => [k, v.slice(0, 20_000)]))
/** A store or a market in an address: letters only, else nothing. */
const scopeWord = (value: unknown) => { const w = text(value).toUpperCase(); return /^[A-Z]{2,12}$/.test(w) ? w : null }
/** Who writes, and what they may do: a price or a cost in the change asks its own right, also when an Undo brings it. */
const person = (request: FastifyRequest) => ({ ...actor(request), ip: request.ip, can: permissionCheckerFor(request) })

export default async function productsTabsRoutes(fastify: FastifyInstance) {
  // ── Families ───────────────────────────────────────────────────────────────────────────────────
  fastify.get('/catalog/families', async () => familiesPage())
  fastify.get('/catalog/families/done', async (request) => ({ sessions: await familiesDone(actor(request).id) }))
  fastify.post('/catalog/families/do', async (request, reply) => {
    try { return await doFamilyMoves({ moves: movesOf(body(request).moves), makes: makesOf(body(request).makes), actor: actor(request) }) } catch (error) { return answer(reply, error) }
  })
  fastify.post<{ Params: { id: string } }>('/catalog/families/done/:id/undo', async (request, reply) => {
    try { return await undoFamilyMoves(request.params.id, actor(request), text(body(request).changeId) || undefined) } catch (error) { return answer(reply, error) }
  })
  fastify.post('/catalog/families/not', async (request, reply) => {
    const b = body(request), key = text(b.key).slice(0, 4000)
    if (!key) return reply.code(400).send({ error: 'No suggestion was named.' })
    if (b.undo === true) await takeBackNotAFamily(key)
    else await sayNotAFamily({ key, productIds: texts(b.productIds, 500), parentId: text(b.parentId) || null, actor: actor(request) })
    return { ok: true }
  })

  // ── The numbers on the tabs ────────────────────────────────────────────────────────────────────
  fastify.get<{ Querystring: { channel?: string; market?: string } }>('/products-tabs/counts', async (request) => tabCounts({ channel: scopeWord(request.query.channel), market: scopeWord(request.query.market), live: permissionCheckerFor(request)(FEATURES.listingsView) }))

  // ── Not finished ───────────────────────────────────────────────────────────────────────────────
  fastify.get('/products-tabs/unfinished', async (request) => {
    const page = await unfinishedPage(actor(request).id)
    // Who may not see costs gets no cost and nothing it could be worked out from.
    if (seesMoney(request)) return page
    const hide = <T extends { costCents: number | null }>(rows: T[]) => rows.map((r) => ({ ...r, costCents: null }))
    return { ...page, rows: hide(page.rows), started: hide(page.started), keep: null }
  })
  fastify.post('/products-tabs/facts', async (request, reply) => {
    const b = body(request), fact = b.fact as FactId
    if (!text(b.id) || !FACTS.includes(fact)) return reply.code(400).send({ error: 'No product or no fact was named.' })
    try {
      if (fact === 'price') await assertRequestPermission(request, 'products.price.edit')
      return await saveFact({ id: text(b.id), fact, value: text(b.value).slice(0, 300), priceCents: Number(b.priceCents), codes: Object.fromEntries(Object.entries((b.codes ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string').slice(0, 500)), photoIds: texts(b.photoIds, 50) }, person(request))
    } catch (error) { return answer(reply, error) }
  })
  fastify.post('/products-tabs/facts/undo', async (request, reply) => {
    const undo = body(request).undo as FactUndo
    try {
      if (undo?.kind === 'fields' && Array.isArray(undo.changes) && undo.changes.some((c) => c?.field === 'basePrice')) await assertRequestPermission(request, 'products.price.edit')
      await undoFact(undo, person(request))
      return { ok: true }
    } catch (error) { return answer(reply, error) }
  })

  // ── AI texts (writing needs the right to run AI, taking over the right to change products) ─────
  fastify.get<{ Querystring: { products?: string; place?: string } }>('/products-tabs/texts', async (request) => {
    const spot = text(request.query.place).toUpperCase().split(':').slice(0, 2).join(':')
    return textsPage(spot ? text(request.query.products).split(',').filter(Boolean).slice(0, 500).map((productId) => ({ productId, spot })) : [])
  })
  fastify.post('/products-tabs/texts/runs', async (request, reply) => {
    const b = body(request), cells = (Array.isArray(b.cells) ? b.cells : []).map((c) => { const x = (c ?? {}) as Record<string, unknown>; return { productId: text(x.productId), place: text(x.place) } }).filter((c) => c.productId && c.place)
    try { return await startRun({ requestKey: text(b.requestKey).slice(0, 100), cells, kinds: kindsOf(b.kinds), mode: b.mode === 'NEXT_TO' ? 'NEXT_TO' : 'EMPTY', actor: actor(request) }) } catch (error) { return answer(reply, error) }
  })
  fastify.get<{ Params: { id: string } }>('/products-tabs/texts/runs/:id', async (request, reply) => { try { return await readRun(request.params.id) } catch (error) { return answer(reply, error) } })
  type Draft = { Params: { id: string } }
  fastify.post<Draft>('/products-tabs/texts/drafts/:id/write', async (request, reply) => {
    const b = body(request)
    try { return await writeDraft(request.params.id, typeof b.wish === 'string' ? { wish: b.wish, now: textsOf(b.texts) } : {}) } catch (error) { return answer(reply, error) }
  })
  fastify.post<Draft>('/products-tabs/texts/drafts/:id/check', async (request, reply) => { try { return await checkDraft(request.params.id, textsOf(body(request).texts)) } catch (error) { return answer(reply, error) } })
  fastify.post<Draft>('/products-tabs/texts/drafts/:id/take', async (request, reply) => {
    const b = body(request), chosen = (b.take ?? {}) as Record<string, unknown>
    const take = Object.fromEntries(TEXT_KINDS.map((k) => [k, chosen[k] === 'new' ? 'new' as const : 'old' as const]))
    try { return await takeDraft(request.params.id, { take, texts: textsOf(b.texts), keep: texts(b.keep, 50), actor: person(request) }) } catch (error) { return answer(reply, error) }
  })
  fastify.post<Draft>('/products-tabs/texts/drafts/:id/leave', async (request, reply) => { try { await leaveDraft(request.params.id, actor(request)); return { ok: true } } catch (error) { return answer(reply, error) } })
  fastify.post<Draft>('/products-tabs/texts/drafts/:id/undo', async (request, reply) => { try { return await undoDraft(request.params.id, person(request)) } catch (error) { return answer(reply, error) } })
  fastify.post<Draft>('/products-tabs/texts/drafts/:id/fact', async (request, reply) => { try { return await addFact(request.params.id, text(body(request).claim), text(body(request).word).slice(0, 200), person(request)) } catch (error) { return answer(reply, error) } })
  fastify.post('/products-tabs/texts/fact/undo', async (request, reply) => { try { await setFeatures(text(body(request).productId), body(request).features ?? null, person(request)); return { ok: true } } catch (error) { return answer(reply, error) } })

  // ── Listings › Not listed yet ──────────────────────────────────────────────────────────────────
  fastify.get<{ Querystring: { place?: string; channel?: string } }>('/products-tabs/missing', async (request) => {
    const page = await missingPage(text(request.query.place).toUpperCase() || null, scopeWord(request.query.channel))
    return seesMoney(request) ? page : { ...page, rows: page.rows.map((r) => ({ ...r, keepCents: null })), hidden: true }
  })
  fastify.post('/products-tabs/missing/never', async (request, reply) => {
    const b = body(request), productIds = texts(b.productIds, 500), place = text(b.place)
    if (!productIds.length || !place.includes(':')) return reply.code(400).send({ error: 'Say which products, and for which place.' })
    await sayNeverHere({ productIds, spot: place.toUpperCase(), undo: b.undo === true, actor: actor(request) })
    return { ok: true }
  })

  type Ready = { Params: { id: string }; Querystring: { place?: string } }
  fastify.get<Ready>('/products-tabs/missing/:id', async (request, reply) => {
    try {
      const view = await readReady(request.params.id, text(request.query.place).toUpperCase())
      // Who may not see costs reads the price without what it leaves.
      return seesMoney(request) ? view : { ...view, checks: view.checks.map((c) => (c.id === 'price' ? { ...c, words: c.words.replace(/ You keep .*$/, '') } : c)) }
    } catch (error) { return answer(reply, error) }
  })
  fastify.post<Ready>('/products-tabs/missing/:id', async (request, reply) => {
    const b = body(request), facts = Object.fromEntries(Object.entries((b.facts ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string').slice(0, 60))
    try { return await saveReady(request.params.id, text(b.place).toUpperCase(), { categoryId: text(b.categoryId).slice(0, 200) || undefined, facts }, person(request)) } catch (error) { return answer(reply, error) }
  })
  fastify.post('/products-tabs/missing/undo', async (request, reply) => { try { await undoReady(body(request).undo as ReadyUndo, person(request)); return { ok: true } } catch (error) { return answer(reply, error) } })
  fastify.get<{ Querystring: { place?: string; q?: string } }>('/products-tabs/categories', async (request, reply) => { try { return await findCategories(text(request.query.place).toUpperCase(), text(request.query.q).slice(0, 100)) } catch (error) { return answer(reply, error) } })

  // ── One product in all its markets ─────────────────────────────────────────────────────────────
  fastify.get<{ Params: { id: string } }>('/products-tabs/markets/:id', async (request, reply) => { try { return await marketsOf(request.params.id) } catch (error) { return answer(reply, error) } })

  // ── Copy to other markets (a window of the studio's sheet; and of Products, for many) ──────────
  /** A press on many products names itself: its copies are taken back together, also after the page was closed. */
  const runOf = (value: unknown) => (/^[\w-]{8,60}$/.test(text(value)) ? text(value) : undefined)
  fastify.post('/products-tabs/copy/many/plan', async (request, reply) => { try { return await copyManyStart(texts(body(request).ids), actor(request)) } catch (error) { return answer(reply, error) } })
  fastify.post<{ Params: { id: string } }>('/products-tabs/copy/:id/plan', async (request, reply) => {
    const b = body(request), want = { from: text(b.from), account: text(b.account) || undefined, to: texts(b.to, 30), onlyEmpty: b.onlyEmpty !== false, productIds: texts(b.productIds) }
    try { return b.many === true ? await copyManyPlan(request.params.id, { ...want, texts: b.texts === true }) : await copyPlan(request.params.id, { ...want, facts: Array.isArray(b.facts) ? texts(b.facts, 300) : undefined }) } catch (error) { return answer(reply, error) }
  })
  fastify.post<{ Params: { id: string } }>('/products-tabs/copy/:id/words', async (request, reply) => { try { return { words: await proposeWords(request.params.id, (Array.isArray(body(request).items) ? body(request).items : []) as WordAsk[]) } } catch (error) { return answer(reply, error) } })
  fastify.post<{ Params: { id: string } }>('/products-tabs/copy/:id/do', async (request, reply) => { try { return await copyDo(request.params.id, ((Array.isArray(body(request).writes) ? body(request).writes : []) as CopyWrite[]).map((w) => ({ spot: text(w?.spot), fact: text(w?.fact), productIds: texts(w?.productIds), value: typeof w?.value === 'string' ? w.value : '', was: typeof w?.was === 'string' ? w.was : '' })), person(request), runOf(body(request).run)) } catch (error) { return answer(reply, error) } })
  fastify.post('/products-tabs/copy/undo', async (request, reply) => { const { undo } = body(request); try { return { ok: true, ...(await copyUndo(Array.isArray(undo) ? texts(undo, 200) : (undo as CopyUndo), person(request))) } } catch (error) { return answer(reply, error) } })

  // ── AI fills the facts (Make ready and the sheet of the studio): asking spends money, saving changes the product ──────────────
  type Facts = { Params: { id: string }; Querystring: { place?: string } }
  /** `EBAY:IT`, or `EBAY:IT@<account>` for another account of the shop. */
  const placeOf = (value: unknown) => { const [spot, account] = text(value).split('@'); return `${spot.toUpperCase()}${account ? `@${account}` : ''}` }
  fastify.get<Facts>('/products-tabs/ai-facts/:id', async (request, reply) => { try { return await aiFactsLook(request.params.id, placeOf(request.query.place)) } catch (error) { return answer(reply, error) } })
  fastify.post<Facts>('/products-tabs/ai-facts/:id/ask', async (request, reply) => { const b = body(request); try { return await aiFactsAsk(request.params.id, placeOf(b.place), { which: b.which === 'ALL' ? 'ALL' : 'MUST', filled: b.filled === true }) } catch (error) { return answer(reply, error) } })
  fastify.post<Facts>('/products-tabs/ai-facts/:id/kind', async (request, reply) => { try { return await aiKindSave(request.params.id, placeOf(body(request).place), text(body(request).kind).slice(0, 200), person(request)) } catch (error) { return answer(reply, error) } })
  fastify.post<Facts>('/products-tabs/ai-facts/:id/save', async (request, reply) => { try { return await aiFactsSave(request.params.id, placeOf(body(request).place), ((Array.isArray(body(request).writes) ? body(request).writes : []) as Array<Record<string, unknown> | null>).map((w) => ({ fact: text(w?.fact), value: typeof w?.value === 'string' ? w.value.trim().slice(0, 4_000) : '', was: typeof w?.was === 'string' ? w.was : '' })), person(request)) } catch (error) { return answer(reply, error) } })
  fastify.post('/products-tabs/ai-facts/undo', async (request, reply) => { try { return await aiFactsUndo(texts(body(request).undo, 20), person(request)) } catch (error) { return answer(reply, error) } })

  // ── The eBay item: three repairs (the window of one listing). Looking reads eBay; sending is off behind a switch ──
  const kindOf = (value: unknown): RepairKind => { const kind = REPAIR_KINDS.find((k) => k === value); if (!kind) throw new RepairError('Nexus does not know this repair.', 400); return kind }
  fastify.post<{ Params: { id: string; kind: string } }>('/products-tabs/ebay-item/:id/:kind', async (request, reply) => { try { return await repairPlan(request.params.id, kindOf(request.params.kind)) } catch (error) { return answer(reply, error) } })
  fastify.post<{ Params: { id: string; kind: string } }>('/products-tabs/ebay-item/:id/:kind/do', async (request, reply) => { try { return await repairDo(request.params.id, kindOf(request.params.kind), text(body(request).token), person(request)) } catch (error) { return answer(reply, error) } })
  fastify.post<{ Params: { log: string } }>('/products-tabs/ebay-item-undo/:log', async (request, reply) => { try { await repairUndo(request.params.log, person(request)); return { ok: true } } catch (error) { return answer(reply, error) } })
}
