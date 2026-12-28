import { describe, expect, it } from 'vitest'
import { sizeSteps, type SizeStepsInput } from './size-steps.js'

const base: SizeStepsInput = { channel: 'AMAZON', ships: 'US', shipped: false, buyer: 'Marco', ordered: 'M', wanted: 'L', wantedHere: 11, orderedHere: true, waitEnds: 'tomorrow 10:00' }
const best = (input: Partial<SizeStepsInput>) => sizeSteps({ ...base, ...input }).steps.find((step) => step.best)

describe('sizeSteps', () => {
  it('Amazon: the buyer cancels, never we; the parcel ships by itself when nobody answers', () => {
    expect(best({})).toMatchObject({ id: 'cancel', action: null, held: null })
    expect(best({})!.after.at(-1)).toBe('No answer by tomorrow 10:00: size M ships as ordered.')
    expect(sizeSteps(base).steps.map((s) => s.action)).not.toContain('CANCEL_ORDER')
  })

  it('eBay: cancel as "buyer asked" with the link; held when the wanted size is not here', () => {
    expect(best({ channel: 'EBAY', canCancel: true })).toMatchObject({ action: 'CANCEL_ORDER', held: null })
    // While Nexus may not cancel there, no step says that it does.
    expect(best({ channel: 'EBAY' })).toMatchObject({ id: 'cancel', action: null, held: null, send: 'Send' })
    expect(sizeSteps({ ...base, channel: 'EBAY' }).steps.map((s) => s.action)).not.toContain('CANCEL_ORDER')
  })

  it('Shopify: the swap is best only when Nexus can change the order; until then it says where', () => {
    expect(best({ channel: 'SHOPIFY', canChangeOrder: true })).toMatchObject({ id: 'swap', action: 'CHANGE_SIZE' })
    expect(best({ channel: 'SHOPIFY' })).toMatchObject({ id: 'swap', action: null, held: null, warn: 'Change the order in Shopify first. Nexus cannot do it yet.' })
    expect(sizeSteps({ ...base, channel: 'SHOPIFY' }).steps.find((s) => s.id === 'cancel')!.held).toMatch(/cannot pay back/)
  })

  it('a buyer who wants another size never finds "keep the old one" picked', () => {
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE']) for (const canCancel of [true, false]) for (const wantedHere of [0, 4, null]) expect(best({ channel, canCancel, wantedHere })?.id, channel).not.toBe('keep')
  })

  it('the wanted size is not here: say so and ask; nobody is told to order it again', () => {
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']) for (const canCancel of [true, false]) {
      const { steps } = sizeSteps({ ...base, channel, canCancel, wantedHere: 0 })
      expect(steps.filter((s) => s.best).map((s) => s.id), channel).toEqual(['ask'])
      expect(steps.map((s) => s.id), channel).toEqual(['ask', 'keep'])
      expect(steps.find((s) => s.id === 'keep')!.best, channel).toBeFalsy()
    }
    expect(sizeSteps(base).steps.map((s) => s.id)).not.toContain('ask')
  })

  it('the size is right: one step; a question or an unclear answer: none, a person reads', () => {
    expect(sizeSteps({ ...base, kind: 'RIGHT' }).steps).toEqual([expect.objectContaining({ id: 'keep', best: true, action: 'RELEASE', send: 'Send and release' })])
    expect(sizeSteps({ ...base, kind: 'RIGHT', waitEnds: null }).steps).toEqual([expect.objectContaining({ action: null, send: 'Send' })])
    expect([sizeSteps({ ...base, kind: 'QUESTION' }).steps, sizeSteps({ ...base, kind: 'UNCLEAR' }).steps]).toEqual([[], []])
  })

  it('Amazon ships it, or it has left: only the return, and who pays the way back only when a rule says it', () => {
    expect(sizeSteps({ ...base, ships: 'AMAZON' }).steps.map((s) => s.id)).toEqual(['return'])
    const back = (wayBack?: SizeStepsInput['wayBack'], channel = 'EBAY') => sizeSteps({ ...base, channel, shipped: true, wayBack }).steps[0]
    expect(back({ pays: 'BUYER', days: 14 })).toMatchObject({ id: 'return', title: 'Offer a return', what: 'They send M back and order L. They pay the way back.', held: null })
    expect(back({ pays: 'BUYER', days: 14 }).warn).toBeUndefined()
    expect(back({ pays: 'US', days: 30 }).what).toBe('They send M back and order L. We pay the way back.')
    // Nobody knows it: the page says so, because the text does not.
    expect(back()).toMatchObject({ what: 'They send M back and order L.', warn: expect.stringContaining('Nexus does not know who pays') })
    expect(back({ pays: null, days: null }, 'AMAZON').warn).toContain('Amazon decides who pays')
    expect(back({ pays: 'BUYER', days: 14, notTaken: true }).held).toContain('not taken back')
  })

  it('"Send it anyway": grey while the switch is off; then it swaps the piece and warns that the order keeps its size', () => {
    const anyway = (input: Partial<SizeStepsInput>) => sizeSteps({ ...base, ...input }).steps.find((s) => s.id === 'anyway')!
    for (const channel of ['AMAZON', 'EBAY', 'ETSY']) expect(anyway({ channel }).held).toContain('switched off')
    expect(anyway({ canSwap: true })).toMatchObject({ held: null, action: 'CHANGE_SIZE', warn: 'Order papers still say M.', after: ['L is kept for this order, M is free again.', 'Pick list and label say L. The order on Amazon still says M.', 'Marco gets the reply.'] })
    expect(anyway({ canSwap: true, best: undefined } as never).best).toBeFalsy()
    // Etsy: the text is copied, no message of ours leaves, so nothing could carry the change.
    expect(anyway({ channel: 'ETSY', canSwap: true }).held).toContain('in the order first')
    expect(anyway({ canSwap: true, wanted: null }).held).toContain('which size')
    expect(best({ channel: 'SHOPIFY', canChangeOrder: true, wanted: null })!.held).toContain('which size')
    expect(sizeSteps({ ...base, orderedHere: false }).steps.find((s) => s.id === 'keep')!.held).toBe('Size M is not here: 0 pieces.')
  })
})
