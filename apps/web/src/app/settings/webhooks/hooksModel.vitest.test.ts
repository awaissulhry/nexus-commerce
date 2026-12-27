/** Settings › Developer › Outgoing webhooks in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { bodyOf, EVENTS, formOf, lastWords, NEW_HOOK, sendsWords, stateOf, testWords, whyHeld, type WebhookRow } from './hooksModel'

const NOW = new Date('2026-12-25T09:00:00Z')
const row = (more: Partial<WebhookRow> = {}): WebhookRow => ({ id: 'w1', label: 'Stock robot', url: 'https://hooks.example/nexus', secretPrefix: 'ab12cd34', events: [], isActive: true, lastFiredAt: null, lastStatus: null, lastError: null, consecutiveFails: 0, createdAt: '2026-12-01T08:00:00Z', ...more })

describe('a webhook in words', () => {
  it('what it sends; a code that nothing sends is told', () => {
    expect(sendsWords([])).toEqual(['Everything Nexus sends'])
    expect(sendsWords(['SUPPLY_STATUS', 'NEW_ORDER'])).toEqual(['Stock alerts'])
    expect(sendsWords(['NEW_ORDER'])).toEqual(['Nothing that Nexus sends today'])
  })
  it('its state: on, fails, paused by a person, paused by Nexus', () => {
    expect([row(), row({ consecutiveFails: 2 }), row({ isActive: false }), row({ isActive: false, consecutiveFails: 10 })].map((one) => stateOf(one).label)).toEqual(['On', 'Does not arrive', 'Paused', 'Paused by Nexus'])
  })
  it('the last message: when, and why it did not arrive', () => {
    expect(lastWords(row(), NOW)).toEqual({ words: 'Nothing sent yet', bad: false })
    expect(lastWords(row({ lastFiredAt: '2026-12-25T08:00:00Z', lastStatus: 204 }), NOW)).toEqual({ words: 'Last message today 09:00: it arrived', bad: false })
    expect(lastWords(row({ lastFiredAt: '2026-12-25T08:00:00Z', lastStatus: 500, lastError: 'HTTP 500: Boom', consecutiveFails: 3 }), NOW)).toEqual({ words: 'Last message today 09:00: it did not arrive, 3 times in a row. Your program answered 500. It said: Boom', bad: true })
    expect(lastWords(row({ lastFiredAt: '2026-12-25T08:00:00Z', lastError: 'timed out', consecutiveFails: 1 }), NOW).words).toBe('Last message today 09:00: it did not arrive. Nobody answered at this address. It said: timed out')
  })
  it('a test', () => {
    expect(testWords({ ok: false, status: 0, error: 'This webhook was made before signing secrets could be read. Recreate it. Nothing was sent.', tookMs: 0 })).toBe('The test did not arrive. This webhook was made before signing secrets could be read. Recreate it. Nothing was sent.')
    expect(testWords({ ok: true, status: 200, error: null, tookMs: 420 })).toBe('The test arrived. Your program answered 200 after 0.4 s.')
    expect(testWords({ ok: false, status: 0, error: null, tookMs: 0 })).toBe('The test did not arrive. Nobody answered at this address.')
  })
})
describe('the form', () => {
  it('everything ticked is kept as "everything"; one box as this one', () => {
    expect(bodyOf({ ...NEW_HOOK, name: ' Robot ', url: ' https://a.example/x ' })).toEqual({ label: 'Robot', url: 'https://a.example/x', events: [] })
    expect(bodyOf({ name: 'R', url: 'https://a.example', events: ['SUPPLY_STATUS'] }).events).toEqual(['SUPPLY_STATUS'])
    expect(formOf(row()).events).toEqual(EVENTS.map((one) => one.value))
    expect(formOf(row({ events: ['NEW_ORDER'] })).events).toEqual([])
  })
  it('says why it waits', () => {
    expect(whyHeld(NEW_HOOK)).toBe('Give it a name first.')
    expect(whyHeld({ ...NEW_HOOK, name: 'R', url: 'http://a.example' })).toBe('The address begins with https://')
    expect(whyHeld({ name: 'R', url: 'https://a.example', events: [] })).toBe('Choose what is sent.')
    expect(whyHeld({ name: 'R', url: 'https://a.example/x', events: ['SUPPLY_STATUS'] })).toBeNull()
  })
  it('a press without a change sends nothing', () => {
    for (const events of [[], ['SUPPLY_STATUS']]) { const one = row({ events }); expect(whyHeld(formOf(one), one)).toBe('Nothing is changed yet.'); expect(whyHeld({ ...formOf(one), name: 'Another' }, one)).toBeNull() }
    const two = row({ events: ['SUPPLY_STATUS', 'SYNC_FAILURE'] })
    expect([whyHeld({ ...formOf(two), events: ['SUPPLY_STATUS', 'SYNC_FAILURE'] }, two), whyHeld({ ...formOf(two), events: ['SYNC_FAILURE'] }, two)]).toEqual(['Nothing is changed yet.', null])
  })
})
