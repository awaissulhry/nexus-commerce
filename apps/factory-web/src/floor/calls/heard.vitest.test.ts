import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { heardLineOf, type HeardCallLine } from './heard'
import { HeardLine } from './view/HeardLine'

const say = (call: HeardCallLine) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor-calls']) }, createElement(HeardLine, { call }))).replace(/<!-- -->/g, '')
const floor = (now: boolean, names: string[] = []) => ({ at: 'FLOOR' as const, now, names })

describe('what the caller may believe', () => {
  it('who has it, and that nobody has seen it yet; who has seen it; never "they know"', () => {
    expect(say({ status: 'SENT', heard: floor(true, ['Seed Red', 'Seed Line']) })).toContain('Sent to Seed Red, Seed Line. Not seen yet.')
    // More than are named: the number says how many.
    expect(say({ status: 'SENT', heard: { ...floor(true, ['Seed Red', 'Seed Line', 'Seed Green']), more: 2 } })).toContain('Sent to Seed Red, Seed Line, Seed Green and 2 more. Not seen yet.')
    expect(say({ status: 'SENT', heard: floor(true) })).toContain('Sent to people who can help and are here now. Not seen yet.')
    expect(say({ status: 'SENT', heard: { at: 'DESIGN_DESK', now: false, names: [] } })).toContain('designer’s desk')
    // A question to the designer: to the designer on the order by name; with nobody on it, to the office.
    expect(say({ status: 'SENT', heard: { at: 'DESIGN_DESK', now: false, names: ['Seed Dina'] } })).toContain('Sent to Seed Dina. Not seen yet.')
    expect(say({ status: 'SENT', heard: { at: 'OFFICE', now: false, names: [] } })).toContain('Sent to the office. Not seen yet.')
    expect(say({ status: 'SEEN', seenBy: 'Seed Red' })).toContain('Seen by Seed Red.')
    expect(say({ status: 'SEEN' })).toContain('Somebody has seen it.')
  })

  it('nobody has it: said as an alarm, with what to do; not known who has it: only that it went out', () => {
    const nobody = say({ status: 'SENT', heard: floor(false) })
    expect(nobody).toContain('Nobody has this on the phone now. Go to the office, or call out loud.')
    expect(nobody).toContain('role="alert"')
    for (const heard of [null, undefined]) expect(heardLineOf({ status: 'SENT', heard })?.key).toBe('heard.sent')
  })

  it('a person hurt and no phone was reached: what to do now is said at once, with the number, not after half a minute; for no other call, and not when a phone was reached', () => {
    const lost = { ...floor(true, ['Seed Red']), phones: { sent: 2, shown: 0, office: 0, nobody: true } }
    const line = (extra: object, call: object = {}) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor-calls']) }, createElement(HeardLine, { call: { status: 'SENT', heard: lost, ...call }, ...extra } as never))).replace(/<!-- -->/g, '')
    const now = new Date().toISOString()
    expect(line({ hurtSince: now, emergency: '112' })).toMatch(/Shout for help now, and call 112\.[^]*No phone could be reached\./)
    expect(line({ hurtSince: now, emergency: null })).toContain('Shout for help now, and call the ambulance.')
    // Only a computer of the office shows it: perhaps nobody sits there.
    expect(line({ hurtSince: now, emergency: '112' }, { heard: { ...lost, phones: { sent: 0, shown: 0, office: 1, nobody: false } } })).toMatch(/Shout for help now, and call 112\.[^]*No phone on the floor could be reached\. 1 device in the office shows it\./)
    expect(line({})).not.toContain('Shout')
    expect(line({ hurtSince: now, emergency: '112' }, { heard: { ...lost, phones: { sent: 2, shown: 0, office: 0, nobody: false } } })).not.toContain('Shout')
  })

  it('a person hurt, marked seen, and nobody has the call: that is said, not that it was seen; for every other call "seen" is an answer', () => {
    const lost = { at: 'FLOOR' as const, now: false, names: [] }
    expect(heardLineOf({ status: 'SEEN', heard: lost, hurt: true })).toEqual({ key: 'heard.nobody', tone: 'danger' })
    expect(heardLineOf({ status: 'SEEN', heard: { ...lost, phones: { sent: 1, shown: 0, nobody: false } }, hurt: true })?.key).toBe('heard.seen')
    expect(heardLineOf({ status: 'SEEN', heard: null, hurt: true })?.key).toBe('heard.seen')
    expect(heardLineOf({ status: 'SEEN', heard: lost })?.key).toBe('heard.seen')
  })

  it('somebody comes, or it is closed: nothing more to say', () => {
    for (const status of ['ON_THE_WAY', 'SOLVED', 'CANCELLED']) expect(say({ status, heard: floor(false) }), status).toBe('')
  })

  it('no word of the floor says that somebody knows, before anybody has seen it; its words are loaded everywhere', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-calls')
    const words = JSON.stringify(messagesFor('en', ['floor-help', 'floor-help2', 'floor-incident', 'floor-calls']))
    for (const comfort of ['They know where you are', 'are told.', 'the team leader comes.']) expect(words, comfort).not.toContain(comfort)
  })
})
