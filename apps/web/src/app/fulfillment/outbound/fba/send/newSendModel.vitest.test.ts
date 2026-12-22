import { describe, expect, it, vi } from 'vitest'

import type { FbaDraftFromNeedAnswer, FbaDraftNeedLine, FbaNeedLeftOut, FbaPlanView, FbaSendDraft, FbaSendLine } from '@nexus/shared/fba-send'

import { startSend, type StartSendCalls } from './newSendModel'

/** Easy send, slice 9 — "New draft": pick SKUs, and the send opens with what Amazon needs of them. */

const line = (id: string, units: number): FbaDraftNeedLine => ({ productId: id, sku: id, units, need: units, free: 50, use: null, added: true, weightMissing: false, words: null })
const out = (id: string, code: FbaNeedLeftOut['code'], words = `${id}: ${code}`): FbaNeedLeftOut => ({ productId: id, sku: id, need: 0, code, words })
const answerOf = (over: Partial<FbaDraftFromNeedAnswer> = {}): FbaDraftFromNeedAnswer => ({
  planId: 'd1', from: 'IT-MAIN', market: 'IT', readyToShipOn: null, readyDayMoved: null, units: 0, lines: [], leftOut: [], message: null, truncated: false, ...over,
})
const factsOf = (ids: string[], over: Partial<FbaSendDraft> = {}) => ({
  market: 'IT', markets: [{ code: 'IT', marketplaceId: 'm', name: 'Amazon IT', accountId: 'a' }], from: { code: 'IT-MAIN' }, skus: ids.map((productId) => ({ productId, sku: productId, free: productId.endsWith('0') ? 0 : 9 })), ...over,
} as unknown as FbaSendDraft)
const saved: FbaSendLine[] = [{ productId: 'A', cases: [], looseUnits: 4 }]

const calls = (over: Partial<StartSendCalls> = {}) => ({
  facts: vi.fn(async () => factsOf(['A', 'B'])),
  need: vi.fn(async () => ({ ok: true as const, answer: { ...answerOf({ lines: [line('A', 4)], leftOut: [out('B', 'NO_NEED')] }), planId: 'd1' } })),
  emptyDraft: vi.fn(async () => ({ ok: true as const, planId: 'd2' })),
  plan: vi.fn(async () => ({ lines: saved.map((l) => ({ ...l, quantity: 4 })) } as unknown as FbaPlanView)),
  save: vi.fn(async () => ({ ok: true as const })),
  ...over,
})

describe('the SKUs picked become a send', () => {
  it('every SKU has a need: one press fills the draft, nothing else is written', async () => {
    const c = calls({ need: vi.fn(async () => ({ ok: true as const, answer: { ...answerOf({ lines: [line('A', 4), line('B', 25)] }), planId: 'd1' } })) })
    expect(await startSend(['A', 'B'], c)).toMatchObject({ ok: true, planId: 'd1', skus: 2 })
    expect(c.need).toHaveBeenCalledWith({ productIds: ['A', 'B'], from: 'IT-MAIN', market: 'IT' })
    expect(c.save).not.toHaveBeenCalled()
    expect(c.emptyDraft).not.toHaveBeenCalled()
  })
  it('a SKU Amazon needs none of was picked on purpose: it comes in at 0, beside the lines that are there', async () => {
    const c = calls()
    const made = await startSend(['A', 'B'], c)
    expect(made).toMatchObject({ ok: true, planId: 'd1', skus: 2 })
    expect(c.save).toHaveBeenCalledWith('d1', [...saved, { productId: 'B', cases: [], looseUnits: 0 }])
    // It is in the send, so the window does not say that it stays out.
    expect(made.ok && made.answer.leftOut).toEqual([])
  })
  it('none is needed: the draft of that warehouse and market still opens, with them at 0', async () => {
    const c = calls({
      need: vi.fn(async () => ({ ok: false as const, words: 'No draft was made.', answer: answerOf({ planId: null, leftOut: [out('A', 'NO_NEED'), out('B', 'NOT_READ')] }) })),
      plan: vi.fn(async () => ({ lines: [] } as unknown as FbaPlanView)),
    })
    expect(await startSend(['A', 'B'], c)).toMatchObject({ ok: true, planId: 'd2', skus: 2 })
    expect(c.emptyDraft).toHaveBeenCalledWith('IT-MAIN', 'IT')
    expect(c.save).toHaveBeenCalledWith('d2', [{ productId: 'A', cases: [], looseUnits: 0 }, { productId: 'B', cases: [], looseUnits: 0 }])
  })
  it('a picked parent adds only its variations with free units', async () => {
    const c = calls({
      facts: vi.fn(async () => factsOf(['V1', 'V0'])),
      need: vi.fn(async () => ({ ok: false as const, words: 'none', answer: answerOf({ planId: null, leftOut: [out('V1', 'NO_NEED'), out('V0', 'NO_NEED')] }) })),
      plan: vi.fn(async () => ({ lines: [] } as unknown as FbaPlanView)),
    })
    await startSend(['PARENT'], c)
    expect(c.save).toHaveBeenCalledWith('d2', [{ productId: 'V1', cases: [], looseUnits: 0 }])
  })
})

describe('when it cannot', () => {
  it('a SKU that cannot be sent at all is not put in; its reason is said', async () => {
    const c = calls({ need: vi.fn(async () => ({ ok: false as const, words: 'No draft was made.', answer: answerOf({ planId: null, message: 'No draft was made.', leftOut: [out('A', 'NO_LISTING', 'A: not listed on Amazon IT')] }) })), facts: vi.fn(async () => factsOf(['A'])) })
    expect(await startSend(['A'], c)).toEqual({ ok: false, words: 'No draft was made. A: not listed on Amazon IT' })
    expect(c.emptyDraft).not.toHaveBeenCalled()
  })
  it('no Amazon account sells in the market: said, and nothing is written', async () => {
    const c = calls({ facts: vi.fn(async () => factsOf(['A'], { markets: [] })) })
    expect(await startSend(['A'], c)).toEqual({ ok: false, words: 'No Amazon account sells in IT' })
    expect(c.need).not.toHaveBeenCalled()
  })
  it('the business sells only in Germany: never asked for Italy', async () => {
    const c = calls({ facts: vi.fn(async () => factsOf(['A', 'B'], { markets: [{ code: 'DE', marketplaceId: 'd', name: 'Amazon DE', accountId: 'a' }] })) })
    await startSend(['A', 'B'], c)
    expect(c.need).toHaveBeenCalledWith({ productIds: ['A', 'B'], from: 'IT-MAIN', market: 'DE' })
  })
  it('refused, or no answer: the words; the draft with the needed SKUs still opens when only the 0 rows failed', async () => {
    expect(await startSend(['A'], calls({ need: vi.fn(async () => ({ ok: false as const, words: 'Refused' })) }))).toEqual({ ok: false, words: 'Refused' })
    expect(await startSend(['A'], calls({ facts: vi.fn(async () => { throw new Error('No answer') }) }))).toEqual({ ok: false, words: 'No answer' })
    const half = await startSend(['A', 'B'], calls({ save: vi.fn(async () => ({ ok: false as const, message: 'x' })) }))
    expect(half).toMatchObject({ ok: true, planId: 'd1', skus: 1 })
    expect(half.ok && half.answer.leftOut.map((l) => l.productId)).toEqual(['B'])
  })
})
