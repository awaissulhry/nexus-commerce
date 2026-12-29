/**
 * "AI fills the facts" on a REAL PostgreSQL with the real sheet and the real writer. Family A is listed at Amazon and eBay in Italy, B only
 * at eBay in Italy; Germany is empty. Every name is invented; the AI is a stand-in and no channel is called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, answers: [] as unknown[], prompts: [] as string[] }))
vi.mock('@nexus/database', () => ({ default: new Proxy({}, { get: (_t, key) => { const client = state.db?.client; if (!client) throw new Error(`no database (read "${String(key)}")`); const value = client[key]; return typeof value === 'function' ? value.bind(client) : value } }) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
const outbound = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: outbound }))
vi.mock('../ai/model-resolver.service.js', async (original) => ({ ...(await original<object>()), getProviderForFeature: async () => ({ name: 'gemini' }), resolveModelForFeature: async () => 'gemini-2.5-flash' }))
vi.mock('../content/content-ai.js', async (original) => ({ ...(await original<object>()), contentAiProblem: async () => null, ask: async (_f: string, _e: unknown, prompt: string, _m: number, read: (a: never) => unknown, onCost?: (usd: number) => void) => {
  state.prompts.push(prompt)
  const next = state.answers.shift()
  if (next instanceof Error || next === undefined) throw next ?? new Error('nobody told the AI what to say')
  onCost?.(0.002)
  const value = read((typeof next === 'function' ? next(prompt) : next) as never)
  if (value === null) throw Object.assign(new Error('The AI gave no text that can be used. Try again.'), { statusCode: 502 })
  return value
} }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { seedCopyShop } from '../../test-support/copy-shop.js'
import { SSR } from '../../test-support/studio-sheet-families.js'
import { aiFactsAsk, aiFactsLook, aiFactsSave, aiFactsUndo, aiKindSave, type AiAnswer } from './ai-facts.js'
import { saveEdits } from './save-edits.js'

const scopedTo = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const scoped = scopedTo(LEGACY_WORKSPACE_ID)
const anna = { id: 'person-anna', name: 'Anna Test' } as never
/** Answers each line of the question by the name of its field. */
const says = (byField: Record<string, unknown>) => (prompt: string) => ({ answers: Object.fromEntries([...prompt.matchAll(/"line":(\d+),"field":"([^"]+)"/g)].map((m) => [m[1], byField[Object.keys(byField).find((k) => m[2].startsWith(k)) ?? ''] ?? null])) })
const facts = (a: AiAnswer) => { if (a.step !== 'FACTS') throw new Error('no facts'); return a }

describe.skipIf(!concurrentDatabaseUrl())(`AI fills the facts (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await state.db.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, ['ai-other-business'])
    await scoped(async () => {
      await seedCopyShop(prisma)
      // More facts than one question holds.
      const schema = await prisma.categorySchema.findFirstOrThrow({ where: { channel: 'EBAY', marketplace: 'IT' } }), definition = schema.schemaDefinition as { aspects: object[] }
      await prisma.categorySchema.update({ where: { id: schema.id }, data: { schemaDefinition: { ...definition, aspects: [...definition.aspects, ...Array.from({ length: 12 }, (_, i) => ({ id: `aspect_Extra${i}`, kind: 'text', label: `Extra${i}`, guidance: 'OPTIONAL', required: false, recommended: false }))] } } })
      await prisma.product.update({ where: { id: SSR.b.root }, data: { description: 'Giacca da moto in vera pelle bovina, chiusura con cerniera. Prodotto in Italia.', categoryAttributes: { material: ['Pelle'] } } })
      const tree = async (channel: string, marketplace: string, nodes: Array<[string, string, boolean]>) => {
        const source = await prisma.marketplaceTaxonomy.create({ data: { channel, marketplace, nextSyncAt: new Date('2099-01-01') } }), snapshot = await prisma.marketplaceTaxonomySnapshot.create({ data: { sourceId: source.id, status: 'SUCCEEDED', completedAt: new Date(), nodeCount: nodes.length } })
        await prisma.marketplaceTaxonomyNode.createMany({ data: nodes.map(([externalId, path, assignable]) => ({ snapshotId: snapshot.id, externalId, path, name: path.split(' > ').pop()!, assignable })) })
        await prisma.marketplaceTaxonomy.update({ where: { id: source.id }, data: { activeSnapshotId: snapshot.id } })
      }
      await tree('EBAY', 'DE', [['1', 'Auto & Motorrad', false], ['177104', 'Auto & Motorrad > Motorradbekleidung > Jacken', true], ['177105', 'Auto & Motorrad > Motorradbekleidung > Hosen', true]])
      await tree('AMAZON', 'IT', [['OUTERWEAR', 'OUTERWEAR', true], ['PANTS', 'PANTS', true]])
    })
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)
  beforeEach(() => { state.answers.length = 0; state.prompts.length = 0; outbound.mockClear() })

  const rows = (productIds: string[], channel: string, marketplace: string) => scoped(() => prisma.channelListing.findMany({ where: { productId: { in: productIds }, channel, marketplace, aliasKey: '' }, select: { productId: true, listingStatus: true, overrideData: true, platformAttributes: true }, orderBy: { productId: 'asc' } }))
  const specifics = async (productId: string, marketplace: string) => ((await rows([productId], 'EBAY', marketplace))[0]?.platformAttributes as { itemSpecifics?: Record<string, unknown> } | undefined)?.itemSpecifics ?? {}
  const B = [SSR.b.root, SSR.b.m]

  it('🔴 looking asks no AI: what is missing, the most it can cost, and what only a person may say', async () => {
    const look = await scoped(() => aiFactsLook(SSR.b.root, 'AMAZON:IT')), of = (which: string, filled: boolean) => look.choices.find((c) => c.which === which && c.filled === filled)!
    expect(state.prompts).toEqual([])
    expect([look.kind.id, look.kind.word, look.place.name, look.problem]).toEqual(['OUTERWEAR', 'kind', 'AMAZON IT', null])
    expect(look.yours).toEqual(['Supplier declared dg hz regulation'])
    expect(of('MUST', false).facts).toBe(1)
    expect(of('ALL', false).facts).toBeGreaterThan(of('MUST', false).facts)
    expect(of('ALL', true).facts).toBeGreaterThan(of('ALL', false).facts)
    expect(of('ALL', false).cents!).toBeGreaterThan(of('MUST', false).cents!)
  }, 120_000)

  it('🔴 the AI proposes, nothing is saved; no price, stock, bar code, size, text or legal word is ever asked', async () => {
    state.answers.push(says({ 'Material 1': { value: 'Pelle', read: 'vera pelle bovina', english: 'Leather' }, 'Closure 1': { value: 'Cerniera', read: 'chiusura con cerniera' }, 'Material 2': { value: 'Kevlar', read: 'con Kevlar' }, 'Country of origin': { value: 'IT' } }))
    const answer = facts(await scoped(() => aiFactsAsk(SSR.b.root, 'AMAZON:IT', { which: 'ALL', filled: false })))
    const asked = [...state.prompts.join('\n').matchAll(/"line":\d+,"field":"([^"]+)"/g)].map((m) => m[1])
    expect(asked.length).toBeGreaterThan(3)
    expect(asked.filter((f) => /price|sku|stock|size|colou?r|title|bullet|description|hazmat|batter|supplier|gift|browse|handling/i.test(f))).toEqual([])
    // The material of the product shows on Amazon already, so it is not asked again; a claim the product does not make, and an origin without its words, never reach the page.
    expect(answer.lines.map((l) => [l.label, l.was, l.value, l.read])).toEqual([['Closure 1', '', expect.stringMatching(/cerniera/i), 'chiusura con cerniera']])
    expect(answer.silent).toContain('Country of origin')
    expect(answer.cents).toBeGreaterThan(0)
    expect(await rows(B, 'AMAZON', 'IT')).toEqual([])
  }, 120_000)

  it('🔴 what a person ticked goes into a draft of this place only, nothing is sent, and Undo takes it all away again', async () => {
    const { saved, undo } = await scoped(() => aiFactsSave(SSR.b.root, 'AMAZON:IT', [{ fact: 'closure_1', value: 'Cerniera', was: '' }], anna))
    expect(saved).toBe(1)
    expect((await rows(B, 'AMAZON', 'IT')).map((r) => [r.productId, r.listingStatus, r.overrideData])).toEqual([[SSR.b.root, 'DRAFT', { closure: ['Cerniera'] }], [SSR.b.m, 'DRAFT', {}]])
    expect(outbound).not.toHaveBeenCalled()
    expect(await scoped(() => aiFactsUndo([undo], anna))).toEqual({ back: 1, kept: 0 })
    expect(await rows(B, 'AMAZON', 'IT')).toEqual([])
    await expect(scoped(() => aiFactsUndo([undo], anna))).rejects.toMatchObject({ statusCode: 410 })
  }, 120_000)

  it('🔴 a fact that is not for the AI is refused, also when somebody sends it by hand', async () => {
    for (const fact of ['supplier_declared_dg_hz_regulation', 'list_price', 'color', 'name', 'productType']) await expect(scoped(() => aiFactsSave(SSR.b.root, 'AMAZON:IT', [{ fact, value: 'x', was: '' }], anna))).rejects.toMatchObject({ statusCode: 400 })
    await expect(scoped(() => aiFactsSave(SSR.b.root, 'AMAZON:IT', [{ fact: 'country_of_origin', value: 'Atlantis', was: '' }], anna))).rejects.toThrow(/no word of/)
    expect(await rows(B, 'AMAZON', 'IT')).toEqual([])
  }, 120_000)

  it('🔴 without a category the AI names some of the downloaded tree only; it goes into a draft, once, and both go back together', async () => {
    const look = await scoped(() => aiFactsLook(SSR.a.root, 'EBAY:DE'))
    expect([look.kind.id, look.kind.live, look.kind.tree, look.kind.cents! > 0]).toEqual([null, false, true, true])
    state.answers.push({ words: ['Jacken', 'Motorradbekleidung'] }, (prompt: string) => { expect(prompt).not.toContain('1. Auto & Motorrad"'); return { kinds: [{ line: 1, why: 'It is a motorcycle jacket.' }, { line: 99, why: 'invented' }] } })
    const answer = await scoped(() => aiFactsAsk(SSR.a.root, 'EBAY:DE', { which: 'MUST', filled: false }))
    expect(answer).toMatchObject({ step: 'KIND', kinds: [{ id: expect.stringMatching(/^17710[45]$/), why: 'It is a motorcycle jacket.' }] })
    expect(answer.step === 'KIND' && answer.kinds).toHaveLength(1)
    for (const wrong of ['1', '999999']) await expect(scoped(() => aiKindSave(SSR.a.root, 'EBAY:DE', wrong, anna))).rejects.toMatchObject({ statusCode: expect.any(Number) })
    const press = await Promise.allSettled([scoped(() => aiKindSave(SSR.a.root, 'EBAY:DE', '177104', anna)), scoped(() => aiKindSave(SSR.a.root, 'EBAY:DE', '177105', anna))])
    expect(press.map((p) => p.status).sort()).toEqual(['fulfilled', 'rejected'])
    const kind = (press.find((p) => p.status === 'fulfilled') as PromiseFulfilledResult<{ undo: string }>).value
    expect((await scoped(() => aiFactsLook(SSR.a.root, 'EBAY:DE'))).kind.id).toBe(press[0].status === 'fulfilled' ? '177104' : '177105')
    if (press[0].status !== 'fulfilled') { await scoped(() => aiFactsUndo([kind.undo], anna)); expect(await rows([SSR.a.root], 'EBAY', 'DE')).toEqual([]); kind.undo = (await scoped(() => aiKindSave(SSR.a.root, 'EBAY:DE', '177104', anna))).undo }
    const one = await scoped(() => aiFactsSave(SSR.a.root, 'EBAY:DE', [{ fact: 'material', value: 'Leder', was: '' }], anna))
    expect(Object.values(await specifics(SSR.a.root, 'DE')).flat()).toContain('Leder')
    expect(await scoped(() => aiFactsUndo([kind.undo, one.undo], anna))).toEqual({ back: 2, kept: 0 })
    expect(await rows([SSR.a.root, SSR.a.m, SSR.a.l], 'EBAY', 'DE')).toEqual([])
  }, 120_000)

  it('🔴 Undo of the category leaves a draft that somebody worked on, and the category somebody chose since', async () => {
    const { undo } = await scoped(() => aiKindSave(SSR.a.root, 'EBAY:DE', '177104', anna))
    await scoped(() => saveEdits({ changes: [{ id: SSR.a.root, field: 'attr_categoryId', value: '177105', target: 'channel', intent: 'set' } as never], marketplaceContexts: [{ channel: 'EBAY', marketplace: 'DE', accountId: SSR.account.EBAY } as never] }, { formulaCascade: false, userId: 'person-anna', logger: { warn: vi.fn(), error: vi.fn() } }))
    expect(await scoped(() => aiFactsUndo([undo], anna))).toEqual({ back: 0, kept: 1 })
    expect(((await rows([SSR.a.root], 'EBAY', 'DE'))[0].platformAttributes as Record<string, unknown>).categoryId).toBe('177105')
    await scoped(() => prisma.channelListing.deleteMany({ where: { channel: 'EBAY', marketplace: 'DE' } }))
  }, 120_000)

  it('🔴 Amazon: the kind goes only where none stands, and a size with its own keeps it, also after Undo', async () => {
    await scoped(async () => { await prisma.product.updateMany({ where: { id: SSR.b.root }, data: { productType: null } }); await prisma.product.updateMany({ where: { id: SSR.b.m }, data: { productType: null } }) })
    await scoped(() => prisma.product.create({ data: { id: 'ai-b-l', sku: 'SSR-B-L', name: 'Roots jacket B L', parentId: SSR.b.root, basePrice: 40, productType: 'PANTS', variantAttributes: { Size: 'L' } } }))
    const kinds = async () => (await scoped(() => prisma.product.findMany({ where: { id: { in: [...B, 'ai-b-l'] } }, select: { id: true, productType: true }, orderBy: { id: 'asc' } }))).map((p) => p.productType)
    expect((await scoped(() => aiFactsLook(SSR.b.root, 'AMAZON:IT'))).kind.id).toBeNull()
    const { undo } = await scoped(() => aiKindSave(SSR.b.root, 'AMAZON:IT', 'OUTERWEAR', anna))
    expect(await kinds()).toEqual(['PANTS', 'OUTERWEAR', 'OUTERWEAR'])
    expect(await scoped(() => aiFactsUndo([undo], anna))).toEqual({ back: 1, kept: 0 })
    expect([await kinds(), await rows(B, 'AMAZON', 'IT')]).toEqual([['PANTS', null, null], []])
    await scoped(async () => { await prisma.product.deleteMany({ where: { id: 'ai-b-l' } }); await prisma.product.updateMany({ where: { id: { in: B } }, data: { productType: 'OUTERWEAR' } }) })
  }, 120_000)

  it('🔴 a listing that stands at the shop: facts are saved in Nexus and not sent, its category is never touched; what somebody typed meanwhile stops the save', async () => {
    const look = await scoped(() => aiFactsLook(SSR.a.root, 'EBAY:IT'))
    expect([look.kind.live, look.kind.id]).toEqual([true, '177104'])
    await expect(scoped(() => aiKindSave(SSR.a.root, 'EBAY:IT', '177104', anna))).rejects.toMatchObject({ statusCode: 409 })
    await expect(scoped(() => aiFactsSave(SSR.a.root, 'EBAY:IT', [{ fact: 'material', value: 'Pelle', was: 'Cotone' }], anna))).rejects.toThrow(/changed on EBAY IT while you looked/)
    const both = await Promise.allSettled(['Pelle', 'Lana'].map((value) => scoped(() => aiFactsSave(SSR.a.root, 'EBAY:IT', [{ fact: 'material', value, was: '' }], anna))))
    expect(both.map((p) => p.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(outbound).not.toHaveBeenCalled()
    const { undo } = (both.find((p) => p.status === 'fulfilled') as PromiseFulfilledResult<{ undo: string }>).value
    expect(await scoped(() => aiFactsUndo([undo], anna))).toEqual({ back: 1, kept: 0 })
    expect(Object.values(await specifics(SSR.a.root, 'IT')).flat()).not.toContain('Pelle')
  }, 120_000)

  it('🔴 a second question that fails does not lose the first one, which is paid for; and the page never asks again by itself after an AI that said nothing', async () => {
    state.answers.push(says({ 'Closure / Fastening': { value: 'Cerniera', read: 'chiusura con cerniera' } }), Object.assign(new Error('The AI did not answer.'), { statusCode: 502 }))
    const answer = facts(await scoped(() => aiFactsAsk(SSR.b.root, 'EBAY:IT', { which: 'ALL', filled: true })))
    expect(state.prompts).toHaveLength(2)
    expect(answer.silent).toContain('Extra11')
    expect(state.answers).toEqual([])
    state.answers.push(Object.assign(new Error('The AI did not answer.'), { statusCode: 502 }))
    await expect(scoped(() => aiFactsAsk(SSR.b.root, 'EBAY:IT', { which: 'ALL', filled: true }))).rejects.toMatchObject({ statusCode: 409, message: 'The AI did not answer.' })
  }, 120_000)

  it('🔴 another business sees nothing of it', async () => {
    const other = scopedTo('ai-other-business'), { undo } = await scoped(() => aiFactsSave(SSR.b.root, 'AMAZON:IT', [{ fact: 'closure_1', value: 'Cerniera', was: '' }], anna))
    for (const work of [() => aiFactsLook(SSR.b.root, 'AMAZON:IT'), () => aiFactsAsk(SSR.b.root, 'AMAZON:IT', { which: 'MUST', filled: false }), () => aiFactsSave(SSR.b.root, 'AMAZON:IT', [{ fact: 'closure_1', value: 'x', was: '' }], anna), () => aiKindSave(SSR.b.root, 'AMAZON:IT', 'OUTERWEAR', anna), () => aiFactsUndo([undo], anna)] as Array<() => Promise<unknown>>) await expect(other(work)).rejects.toMatchObject({ statusCode: 404 })
    expect(state.prompts).toEqual([])
    await scoped(() => aiFactsUndo([undo], anna))
  }, 120_000)
})
