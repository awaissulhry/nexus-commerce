/**
 * Messages — every ready answer of the size card, for every channel, step and language, goes through the same check as a text
 * a person writes: no forbidden link, no gap, short enough, and really in the language of the buyer.
 */
import { describe, expect, it } from 'vitest'
import { checkMessage } from '@nexus/shared/message-check'
import { guessLanguage } from '@nexus/shared/message-language'
import type { MessageRoute } from '@nexus/shared/messages'
import { sizeSteps } from '@nexus/shared/size-steps'
import { stepReply, type StepTextInput } from './size-texts.js'

const ROUTE: Record<string, MessageRoute> = { AMAZON: 'AMAZON_MAIL', EBAY: 'EBAY', SHOPIFY: 'EMAIL', ETSY: 'ETSY' }
const LANGUAGES = ['it', 'de', 'fr', 'es', 'en']
const base: StepTextInput = { kind: 'OTHER', channel: 'AMAZON', ships: 'US', shipped: false, ordered: 'M', wanted: 'L', language: 'it', until: new Date('2027-01-08T09:00:00Z'), timeZone: 'Europe/Rome', link: 'https://www.ebay.it/itm/110000000001', cancels: false }

const cases = Object.keys(ROUTE).flatMap((channel) => (['RIGHT', 'OTHER'] as const).flatMap((kind) => [[false, false], [true, false], [false, true]].flatMap(([shipped, canCancel]) => ['L', null].flatMap((wanted) => [4, 0].flatMap((here) =>
  sizeSteps({ kind, channel, ships: 'US', shipped, buyer: 'Marta', ordered: 'M', wanted, wantedHere: wanted ? here : null, orderedHere: true, waitEnds: 'tomorrow', canCancel, canSwap: canCancel, canChangeOrder: canCancel }).steps.map((step) => ({ channel, kind, shipped, wanted, step })))))))

describe('the ready answers', () => {
  it('pass the check of their channel in five languages', () => {
    let seen = 0
    for (const { channel, kind, shipped, wanted, step } of cases) for (const language of LANGUAGES) {
      const reply = stepReply(step, { ...base, channel, kind, shipped, wanted, language, cancels: step.action === 'CANCEL_ORDER' })
      if (step.held) { expect(reply).toBeNull(); continue }
      const where = `${channel} ${kind} ${step.id} ${language}: ${reply?.text}`
      expect(reply, where).not.toBeNull()
      expect(checkMessage({ text: reply!.text, route: ROUTE[channel], language }), where).toEqual([])
      expect(guessLanguage(reply!.text), where).toBe(language)
      expect(reply!.text, where).not.toMatch(/\b(?:undefined|null)\b|\{|\[/)
      seen++
    }
    expect(seen).toBeGreaterThan(100)
  })

  it('says when the parcel leaves, in the language and on the clock of the buyer; and the page of the size on eBay', () => {
    const say = (over: Partial<StepTextInput>) => stepReply({ id: 'cancel', held: null }, { ...base, ...over })!
    expect(say({ language: 'de' }).text).toMatch(/bis Freitag, 8\. Januar um 10:00/)
    expect(say({ language: 'en', timeZone: 'Europe/London' }).text).toMatch(/Friday 8 January at 09:00/)
    expect(say({ until: null }).text).not.toMatch(/Se non annulla/)
    expect(say({ channel: 'EBAY' })).toEqual({ text: expect.stringMatching(/la taglia L qui: https:\/\/www\.ebay\.it\/itm\/110000000001$/), textEn: expect.stringMatching(/size L here: https/) })
    // Only a real cancel says "we have cancelled it".
    expect(say({ channel: 'EBAY', language: 'en' }).text).not.toMatch(/have cancelled/)
    expect(say({ channel: 'EBAY', language: 'en', cancels: true }).text).toMatch(/have cancelled/)
    // A language we have no text for: English.
    expect(say({ language: 'nl' }).text).toMatch(/^Hello/)
  })
})
