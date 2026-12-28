import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { changedChannelChoices, leftoversToSave } from './leftovers'
import { stepBefore, stepNumber } from './steps'

const IT = { platform: 'AMAZON', marketplace: 'IT' }, DE = { platform: 'EBAY', marketplace: 'DE' }
const shared = { parentSku: 'shared', childSku: 'shared' }

describe('what a step hands over when it is left', () => {
  it('goes out with the state that is there already', () => {
    expect(leftoversToSave({ attributes: { brand: 'A' }, pricing: { basePrice: 199.9 } }, { state: { pricing: { basePrice: 25.9 } } }))
      .toEqual({ state: { attributes: { brand: 'A' }, pricing: { basePrice: 25.9 } } })
  })
  it('sends nothing that the step did not hand over', () => {
    expect(leftoversToSave({ a: 1 }, null)).toEqual({})
    expect(leftoversToSave({ a: 1 }, { state: {}, channelStates: {} })).toEqual({})
  })
  it('keeps an empty choice of channels: the person took all of them away', () => {
    expect(leftoversToSave({}, { channels: [] })).toEqual({ channels: [] })
  })
})

describe('step 1, left without Continue', () => {
  const was = { skuStrategy: shared, fulfillmentMethod: 'FBM', channels: [IT] }
  it('hands over nothing when nothing was changed, so that a preset can still fill the defaults', () => {
    expect(changedChannelChoices(was, { ...was, channels: [{ ...IT }] }, undefined)).toBeNull()
  })
  it('hands over the new channels only', () => {
    expect(changedChannelChoices(was, { ...was, channels: [IT, DE] }, undefined)).toEqual({ state: {}, channels: [IT, DE] })
  })
  it('hands over the changed part of the SKU choice beside the saved one', () => {
    expect(changedChannelChoices(was, { ...was, skuStrategy: { ...shared, childSku: 'per-marketplace' }, fulfillmentMethod: 'FBA' }, { fbaFbm: 'suffixed' }))
      .toEqual({ state: { skuStrategy: { fbaFbm: 'suffixed', childSku: 'per-marketplace' }, fulfillmentMethod: 'FBA' } })
  })
})

describe('the hidden step', () => {
  it('has no number, and Back goes past it: it sends the person forward again', () => {
    expect([1, 2, 4, 9].map(stepNumber)).toEqual([1, 2, 3, 8])
    expect(stepBefore(4)).toBe(2)
    expect(stepBefore(5)).toBe(4)
    expect(stepBefore(1)).toBe(1)
  })
})

describe('every way out of a step asks it first', () => {
  const client = readFileSync(new URL('../ListWizardClient.tsx', import.meta.url), 'utf8')
  it('Continue, Back, a click on a step, and Save draft & close', () => {
    expect(client).toMatch(/const navigateTo = useCallback\(\s*\(target: number, forward = false\) => \{\s*const left = takeLeftovers\(forward\)/)
    expect(client).toMatch(/navigateTo\(currentStep \+ 1, true\)/)
    expect(client).toMatch(/persist\(takeLeftovers\(false\)\)/)
  })
  it('the steps that save after a wait hand over what they hold', () => {
    for (const step of ['Step1Channels', 'Step3ProductType', 'Step4Attributes', 'Step5Variations', 'Step8Pricing']) {
      expect(readFileSync(new URL(`../steps/${step}.tsx`, import.meta.url), 'utf8'), step).toMatch(/setBeforeLeave\(/)
    }
  })
})
