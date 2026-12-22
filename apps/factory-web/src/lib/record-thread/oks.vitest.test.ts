import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ReaderProvider } from '../i18n/provider'
import { OkPills } from './card/view/OkPills'
import { offersOk, oksAfter, withOksOf } from './oks'
import { PartnerColumn } from './partner/view/PartnerColumn'
import type { PortalThreadMessage } from './partner/model'
import { render, textOf } from './parts/testing'
import { atSpeed, nextSpeed, speedOf, VOICE_SPEEDS } from './voice/speed'
import { VoiceBubble } from './voice/view/VoiceBubble'

/** One tap under a message ("OK · 3"), and how fast a voice message plays. */
describe('one tap says OK', () => {
  it('counts, says who by name, and what the reader said; a press on one’s own takes it back', () => {
    const html = render(createElement(OkPills, { oks: { ok: 3, later: 0, mine: 'OK', who: ['Sam Sales', 'Bianca Buyer'] }, offer: false, onSay: () => undefined }))
    expect(textOf(html).trim()).toBe('OK · 3')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('aria-label="You said OK. Press to take it back · OK: Sam Sales, Bianca Buyer and 1 more"')
    expect(textOf(render(createElement(OkPills, { oks: { ok: 1, later: 1, mine: null, who: ['Sam Sales', 'Dina'] }, offer: false, onSay: () => undefined })))).toContain('OK Later')
    // Two words and one list of names: only counted, so nobody is said to have said the other word.
    expect(render(createElement(OkPills, { oks: { ok: 1, later: 1, mine: null, who: ['Sam Sales', 'Dina'] }, offer: false }))).toContain('aria-label="1 said OK"')
  })
  it('the newest message of the other side offers it; answered, or one’s own: it does not', () => {
    const list = [{ id: 'a', mine: false, quiet: false }, { id: 'b', mine: false, quiet: false }, { id: 'line', mine: false, quiet: true }]
    expect(offersOk(list)).toBe('b')
    expect(offersOk([...list, { id: 'c', mine: true, quiet: false }])).toBeNull()
    expect(offersOk([{ id: 'a', mine: false, quiet: false, oks: { ok: 1, later: 0, mine: 'OK' as const } }])).toBeNull()
    expect(render(createElement(OkPills, { oks: null, offer: true, onSay: () => undefined }))).toContain('fw-rt-ok is-offer')
    expect(render(createElement(OkPills, { oks: null, offer: true }))).toBe('')
  })
  it('reads right the moment it is pressed, and nothing said leaves no pill', () => {
    expect(oksAfter({ ok: 1, later: 0, mine: null, who: ['Sam'] }, 'OK')).toEqual({ ok: 2, later: 0, mine: 'OK', who: ['Sam'] })
    expect(oksAfter({ ok: 2, later: 0, mine: 'OK' }, null)).toEqual({ ok: 1, later: 0, mine: null })
    expect(oksAfter(null, 'LATER')).toEqual({ ok: 0, later: 1, mine: 'LATER' })
    expect(withOksOf([{ id: 'a', oks: { ok: 1, later: 0, mine: 'OK' as const } }, { id: 'b' }], 'a', { ok: 0, later: 0, mine: null })[0]!.oks).toBeUndefined()
  })
  it('in the customer’s chat, in its own words; a page that only reads offers none', () => {
    const message: PortalThreadMessage = { id: 'm1', side: 'company', channel: 'portal', author: { name: 'Sam Sales', mine: false }, body: 'It leaves on Friday.', at: '2026-12-22T10:00:00.000Z' }
    const draw = (composer: boolean, locale: 'en' | 'it' = 'en') => render(createElement(ReaderProvider, { reader: 'outside' }, createElement(PartnerColumn, { model: { kind: 'record', state: 'ready', title: 'Messages', recordName: 'Your order 14', companyName: 'Seed Factory A', messages: [message], composer: composer ? { value: '', busy: false, held: null } : null }, actions: { onOk: () => undefined } })), locale)
    expect(draw(true)).toContain('aria-label="Say OK: you read it"')
    expect(draw(true, 'it')).toContain('Dite OK')
    expect(draw(false)).not.toContain('fw-rt-ok')
  })
})

describe('how fast a voice message plays', () => {
  it('1× · 1.5× · 2× and back; anything else kept is 1×', () => {
    expect(VOICE_SPEEDS.map(nextSpeed)).toEqual([1.5, 2, 1])
    expect([speedOf('1.5'), speedOf('2'), speedOf('9'), speedOf(null)]).toEqual([1.5, 2, 1, 1])
    const element = { playbackRate: 1, defaultPlaybackRate: 1 } as HTMLAudioElement
    atSpeed(element, 1.5)
    expect([element.playbackRate, element.defaultPlaybackRate]).toEqual([1.5, 1.5])
  })
  it('stands on a voice message that can play, with what the press does', () => {
    expect(render(createElement(VoiceBubble, { fileId: 'f1', seconds: 21 }))).not.toContain('fw-rt-speed') // no sound here yet
  })
})
