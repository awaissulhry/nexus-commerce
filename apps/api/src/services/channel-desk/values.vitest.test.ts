/** Field mapping › Values and sizes: what a market gets for our word, and that a word goes back. Real database, no channel, no AI. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../ai/model-resolver.service.js', () => ({ getProviderForFeature: async () => null, resolveModelForFeature: async () => 'none' }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import * as undo from '../change-history/undo.service.js'
import * as values from './values.js'

const inShop = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const viewer = { userId: null, can: () => true, bulk: {} as never }

beforeAll(async () => {
  await inShop(async () => {
    const p = prisma
    for (const [channel, code, language] of [['EBAY', 'DE', 'de'], ['EBAY', 'IT', 'it'], ['AMAZON', 'DE', 'de']]) await p.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language, languages: [language] } as never })
    await p.customAttribute.create({ data: { code: 'color', label: 'Color', type: 'text', semanticKey: 'color', group: { create: { code: 'look', label: 'Look' } }, options: { create: [{ code: 'black', label: 'Nero', metadata: { labels: { it: 'Nero', de: 'Schwarz' } } }] } } as never })
    for (const [id, colour] of [['vm1', 'Nero'], ['vm2', 'Nero'], ['vm3', 'Verde bosco'], ['vm4', 'Rosso']]) {
      await p.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, categoryAttributes: { variations: { color: colour } } } as never })
      for (const [channel, marketplace] of [['EBAY', 'DE'], ['EBAY', 'IT'], ['AMAZON', 'DE']]) await p.channelListing.create({ data: { productId: id, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, listingStatus: 'ACTIVE' } as never })
    }
  })
}, 600_000)
afterAll(async () => { await state.db?.close?.() })

describe('what a market gets for our word', () => {
  it('a word the dictionary knows is no gap; our own words have no column in our own language', () => inShop(async () => {
    const colour = (await values.readField('color'))!
    expect(colour.places.map((p) => p.id)).toEqual(['EBAY|DE', 'AMAZON|DE'])
    const black = colour.rows.find((r) => r.value === 'Nero')!, green = colour.rows.find((r) => r.value === 'Verde bosco')!
    expect([black.products, black.english, black.cells['EBAY|DE'].word, black.missing]).toEqual([2, 'Black', 'Schwarz', 0])
    expect([green.products, green.cells['EBAY|DE'].state, green.missing]).toEqual([1, 'missing', 2])
    expect((await values.readValues()).fields[0]).toMatchObject({ attribute: 'color', label: 'Colour', missing: 4 })
  }))
  it('a word written for one channel is the proposal for the other; without AI it says so', () => inShop(async () => {
    const { before } = await values.saveValues('color', [{ value: 'Verde bosco', channel: 'EBAY', market: 'DE', word: 'Waldgrün' }], null)
    expect(before).toEqual([{ value: 'Verde bosco', channel: 'EBAY', market: 'DE', word: null }])
    const p = (await values.proposeValues('color'))!
    expect(p.proposals.filter((x) => x.value === 'Verde bosco')).toEqual([{ value: 'Verde bosco', channel: 'AMAZON', market: 'DE', word: 'Waldgrün', from: 'your eBay Germany list' }])
    expect(p.proposals.filter((x) => x.value === 'Rosso').map((x) => [x.channel, x.word, x.from])).toEqual([['EBAY', 'Rot', 'the word book of Nexus'], ['AMAZON', 'Rot', 'the word book of Nexus']])
    expect([p.open, p.note, (await values.readField('color'))!.missing]).toEqual([0, null, 3])
    await values.saveValues('color', before, null)
    expect((await values.proposeValues('color'))!.note).toMatch(/AI is not switched on/)
  }))
  it('a market without a column and an empty word are refused', () => inShop(async () => {
    await expect(values.saveValues('color', [{ value: 'Nero', channel: 'EBAY', market: 'FR', word: 'Noir' }], null)).rejects.toThrow(/no column/)
    await expect(values.saveValues('color', [{ value: 'Nero', channel: 'EBAY', market: 'DE', word: '  ' }], null)).rejects.toThrow(/letters/)
  }))
})
describe('Undo in Change history', () => {
  it('puts the word back, and asks when somebody changed it since', () => inShop(async () => {
    const write = async (word: string) => { await values.saveValues('color', [{ value: 'Nero', channel: 'EBAY', market: 'DE', word }], null); return `audit:${(await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'FieldValueMap' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })).id}` }
    const first = await write('Tiefschwarz')
    await new Promise((r) => setTimeout(r, 5))
    const second = await write('Rabenschwarz')
    expect(await undo.lookUndo(second, viewer)).toEqual({ ok: true, asks: false })
    expect(await undo.lookUndo(first, viewer)).toMatchObject({ asks: true, question: { changed: true } })
    expect(await undo.runUndo(second, viewer, false)).toMatchObject({ ok: true })
    expect((await values.readField('color'))!.rows.find((r) => r.value === 'Nero')!.cells['EBAY|DE']).toMatchObject({ state: 'list', word: 'Tiefschwarz' })
    expect(await undo.runUndo(second, viewer, true)).toMatchObject({ ok: false, status: 409 })
  }))
})
describe('sizes', () => {
  it('a scale reads as a table; a missing size is said, and a size goes back', () => inShop(async () => {
    const { before } = await values.saveSizes('Men jackets', [{ from: 'IT', to: 'ALPHA', value: '50', word: 'L' }, { from: 'IT', to: 'UK', value: '50', word: '40' }, { from: 'IT', to: 'ALPHA', value: '52', word: 'XL' }], null)
    const [scale] = await values.readSizes()
    expect([scale.label, scale.from, scale.to, scale.rows.map((r) => r.value), scale.missing, scale.used]).toEqual(['Men jackets', 'IT', ['UK', 'ALPHA'], ['50', '52'], 1, false])
    await values.saveSizes('MEN_JACKETS', before, null)
    expect(await values.readSizes()).toEqual([])
  }))
})
