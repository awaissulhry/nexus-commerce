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
    expect(best({ channel: 'EBAY' })).toMatchObject({ action: 'CANCEL_ORDER', held: null })
    expect(best({ channel: 'EBAY', wantedHere: 0 })!.held).toBe('L is not here: 0 pieces.')
  })

  it('Shopify: the swap is best only when Nexus can change the order; until then it says where', () => {
    expect(best({ channel: 'SHOPIFY', canChangeOrder: true })).toMatchObject({ id: 'swap', action: 'CHANGE_SIZE' })
    expect(best({ channel: 'SHOPIFY' })!.id).toBe('keep')
    expect(sizeSteps({ ...base, channel: 'SHOPIFY' }).steps[0].held).toMatch(/Change it in Shopify/)
  })

  it('Amazon ships it, or it has left: only the free return', () => {
    expect(sizeSteps({ ...base, ships: 'AMAZON' }).steps.map((s) => s.id)).toEqual(['return'])
    expect(sizeSteps({ ...base, channel: 'EBAY', shipped: true }).steps.map((s) => s.id)).toEqual(['return'])
  })

  it('"Send it anyway" is always grey: Nexus cannot swap the stock yet; a size that is not here cannot be kept', () => {
    for (const channel of ['AMAZON', 'EBAY', 'ETSY']) expect(sizeSteps({ ...base, channel }).steps.find((s) => s.id === 'anyway')!.held).toBeTruthy()
    expect(sizeSteps({ ...base, orderedHere: false }).steps.find((s) => s.id === 'keep')!.held).toBe('Size M is not here: 0 pieces.')
  })
})
