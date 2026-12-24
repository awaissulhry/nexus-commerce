import { describe, expect, it } from 'vitest'
import { partnerSentence, topicOfNotice } from '../../portal/notifications/messages'
import { frequencyOf } from '../../portal/notifications/topics'
import { garmentToldAs } from './told'

const said = (recordLabel: string, params: object, locale: 'en' | 'it' = 'en') => partnerSentence({ messageKey: 'portal.repair.sent_back', recordLabel, params }, locale, 'Seed A', 'Europe/Rome')

describe('a garment that goes back to its customer', () => {
  it('named as they name it: the style, their own number of the return; never a number of ours', () => {
    expect(garmentToldAs({ style: { en: 'Race suit No. 8', it: 'Tuta da gara n. 8' }, of: { kind: 'RETURN', seq: 4 } })).toEqual({ en: 'Race suit No. 8 (your return 4)', it: 'Tuta da gara n. 8 (il vostro reso 4)' })
    expect(garmentToldAs({ style: null, of: { kind: 'COMPLAINT', seq: null } })).toEqual({ en: 'Your garment', it: 'Il vostro capo' })
  })

  it('says what was done and how it goes, in their language', () => {
    expect(said('Race suit No. 8 (your return 4)', { done: 'REPAIRED', carrier: 'Made-up Courier' })).toBe('Race suit No. 8 (your return 4): repaired, and on its way back to you with Made-up Courier')
    expect(said('Your garment', { done: 'ALTERED', carrier: null })).toBe('Your garment: altered, and on its way back to you')
    expect(said('Your garment', { done: 'AS_IT_WAS', fetched: true, carrier: 'x' })).toBe('Your garment: not repaired, and handed over to you or your courier')
    expect(said('Il vostro capo', { done: 'REPAIRED', carrier: null }, 'it')).toBe('Il vostro capo: riparazione finita, il capo è in viaggio verso di voi')
  })

  it('goes at once, as every delivery: nobody waits for a summary of it', () => {
    const topic = topicOfNotice({ messageKey: 'portal.repair.sent_back', recordLabel: 'x', params: {} }, () => null)
    expect(topic).toBe('SHIPPED')
    expect(frequencyOf(topic!, new Map([['SHIPPED', 'DAILY']]))).toBe('INSTANT')
  })
})
