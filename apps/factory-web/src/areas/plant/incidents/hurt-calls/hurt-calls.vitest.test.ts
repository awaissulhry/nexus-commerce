import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../../messages/en/plant-incidents.json'
import it_ from '../../../../../messages/it/plant-incidents.json'
import { NO_REPORT_REASONS } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { draftFromCall, reportBody, reportHeld } from '../model'
import { INCIDENT_NAMESPACES } from '../view/parts'
import type { HurtCall } from './api'
import { HurtCallsView } from './HurtCallsView'
import { OpenedCallsView, type OpenedState } from './HurtCallWindow'

const call: HurtCall = {
  id: 'call-1',
  companyId: 'company-1',
  site: { id: 'site-1', code: 'S1', name: 'Seed plant' },
  calledAt: '2026-12-01T09:42:00.000Z',
  closedAt: '2026-12-01T09:55:00.000Z',
  station: { id: 'station-1', code: 'ST-3', name: 'Stitching 3' },
  place: null,
  dueAt: '2026-12-02T09:42:00.000Z',
  law: 'DPR 1124/1965 art. 53',
  callerKnown: true,
  stillOpen: false,
  calledTwice: false,
  calledOff: false,
  takenBack: false,
  mistake: false,
  canOpen: false,
  came: [
    { name: 'Sara Seed', office: false, at: '2026-12-01T09:43:00.000Z', here: '2026-12-01T09:45:00.000Z', withdrew: false },
    { name: null, office: false, at: '2026-12-01T09:44:00.000Z', here: null, withdrew: false },
    { name: 'Omar Seed', office: true, at: '2026-12-01T09:44:00.000Z', here: null, withdrew: true },
  ],
  reports: [{ id: 'inc-1', number: 'INC-2026-0012', kind: 'INJURY', occurredAt: '2026-12-01T09:40:00.000Z', version: 1 }],
  canReport: true,
  canAnswer: true,
}
const draw = (over: Partial<HurtCall> = {}, now = '2026-12-01T10:00:00.000Z', calls: HurtCall[] = [{ ...call, ...over }]) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'lists', 'records']) }, createElement(WithMessages, { namespaces: INCIDENT_NAMESPACES, children: createElement(HurtCallsView, { model: { calls, more: false, busy: null, problem: null, now } }) }))).replace(/<!-- -->/g, '')

describe('the calls for a hurt person without a report', () => {
  it('says how many, in words', () => {
    expect(draw()).toContain('A call for a hurt person has no report yet')
    expect(draw({}, undefined, [call, { ...call, id: 'second' }])).toContain('2 calls for a hurt person have no report yet')
  })

  it('say when, where and until when, with the three ways on', () => {
    const html = draw()
    for (const words of ['Stitching 3', 'Seed plant', 'DPR 1124/1965 art. 53', 'It is INC-2026-0012', 'Make the report…', 'No report…']) expect(html).toContain(words)
    expect(html).not.toContain('Late')
    expect(draw({}, '2026-12-03T00:00:00.000Z')).toContain('Late')
    // Nothing waits: nothing stands there.
    expect(draw({}, undefined, [])).toBe('')
  })

  it('say who came, with their times; never the one who could not come, and no name the site does not show', () => {
    const html = draw()
    expect(html).toMatch(/Came: Sara Seed \d\d:43 \(there \d\d:45\), somebody of the floor \d\d:44/)
    expect(html).not.toContain('Omar Seed')
    expect(html).not.toMatch(/nobody closed it|Called twice/)
    // Nobody closed it: first that, and no report of a call that is still open.
    const open = draw({ stillOpen: true, came: [] })
    for (const words of ['Still open: nobody closed it', 'It is over: close the call']) expect(open).toContain(words)
    expect(open).not.toMatch(/Make the report…|No report…|It is INC/)
    expect(draw({ calledTwice: true })).toContain('Called twice, then taken back')
    expect(draw({ calledOff: true })).toContain('Somebody else closed it as a mistake')
    expect(draw({})).not.toContain('as a mistake')
  })

  it('said to be a mistake while somebody stood there: they are named first, as who to ask; never who only said that they come, could not, or has no name here', () => {
    const mistake = { calledOff: true, takenBack: true, mistake: true }
    const html = draw(mistake)
    expect(html).toMatch(/<b>Ask Sara Seed: they stood there\.<\/b>[^]*Came: Sara Seed[^]*Yes, it was a mistake/)
    expect(html).not.toMatch(/Ask [^.]*Omar|Ask [^.]*somebody/)
    const there = call.came[0]!
    expect(draw({ ...mistake, came: [there, { ...there, name: 'Lea Seed' }, { ...there, name: null }] })).toContain('Ask Sara Seed, Lea Seed: they stood there.')
    for (const over of [{}, { ...mistake, came: [{ ...there, name: null }] }, { ...mistake, came: [{ ...there, here: null }] }]) expect(draw(over)).not.toContain('Ask ')
  })

  it('who may read it has one press to who called and what was said; nobody else sees that there is such a press', () => {
    expect(draw({ canOpen: true })).toContain('Who called and what was said')
    expect(draw()).not.toContain('Who called and what was said')
    expect(draw({ takenBack: true })).toContain('Taken back after help came')
  })

  it('outside Italy the time is the factory’s own rule; who may only report has no other button', () => {
    expect(draw({ law: null })).toContain('own rule')
    const html = draw({ canAnswer: false })
    expect(html).toContain('Make the report…')
    expect(html).not.toMatch(/No report…|INC-2026-0012/)
  })

  it('has every word in both languages', () => {
    for (const words of [en, it_]) for (const reason of NO_REPORT_REASONS) expect(words.hurtCall.reason[reason]).toBeTruthy()
    expect(Object.keys(en.hurtCall)).toEqual(Object.keys(it_.hurtCall))
  })
})

describe('the opened call', () => {
  const show = (opened: OpenedState, problem: string | null = null) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', INCIDENT_NAMESPACES), children: createElement(WithMessages, { namespaces: INCIDENT_NAMESPACES, children: createElement(OpenedCallsView, { opened, problem }) }) } as never)).replace(/<!-- -->/g, '')
  const said = { id: 'call-1', calledAt: '2026-12-01T09:42:00.000Z', caller: 'Sara Seed', words: 'Made-up: cut in the hand', answer: 'Made-up: bandaged', files: [{ id: 'f1', name: 'a.jpg', kind: 'PHOTO', contentType: 'image/jpeg' }, { id: 'f2', name: 'b.webm', kind: 'AUDIO', contentType: 'audio/webm' }], erased: false }
  it('says who called, the words, the answer and the files, and that the opening was recorded', () => {
    const html = show({ state: 'open', value: { calls: [said], recorded: true } })
    for (const words of ['Sara Seed', 'cut in the hand', 'bandaged', 'Photo 1', 'Voice note 2', 'This opening was recorded.']) expect(html).toContain(words)
  })
  it('a call nobody was signed in for, and one whose health is gone, say so', () => {
    expect(show({ state: 'open', value: { calls: [{ ...said, caller: null, files: [] }], recorded: true } })).toContain('This call names nobody')
    const gone = show({ state: 'open', value: { calls: [{ ...said, caller: null, words: null, answer: null, files: [], erased: true }], recorded: false } })
    expect(gone).toContain('erased after their time')
    expect(gone).toContain('Nothing is left to read.')
    expect(gone).not.toContain('names nobody')
  })
  it('a read that fails says why', () => {
    expect(show({ state: 'error', problem: 'problem.read' })).toMatch(/role="(alert|status)"/)
  })
})

describe('the report made of a call', () => {
  it('opens as an injury with the time and the place of the call; only what happened is left to say', () => {
    const draft = draftFromCall(call)
    expect(draft).toMatchObject({ kind: 'INJURY', occurredAt: call.calledAt, stationId: 'station-1', place: '', callId: 'call-1' })
    const now = new Date('2026-12-01T10:00:00.000Z')
    expect(reportHeld(draft, now)).toBe('held.report.what')
    expect(draft.immediateAction).toBe('')
    expect(draftFromCall(call, 'Came to help: Sara Seed 09:43.').immediateAction).toBe('Came to help: Sara Seed 09:43.')
    const said = { ...draft, what: 'A made-up cut', callerHurt: true }
    expect(reportHeld(said, now)).toBeNull()
    expect(reportBody(said, { companyId: 'company-1', siteId: 'site-1' })).toMatchObject({ helpCallId: 'call-1', callerHurt: true, stationId: 'station-1' })
    // A near miss hurt nobody: the one who called does not go into it.
    expect(reportBody({ ...said, kind: 'NEAR_MISS' }, { companyId: 'company-1', siteId: 'site-1' })).not.toHaveProperty('callerHurt')
  })

  it('a call from somewhere else brings the words of the place, and asks where when it said none', () => {
    expect(draftFromCall({ ...call, station: null, place: 'The yard' })).toMatchObject({ stationId: null, place: 'The yard' })
    const none = { ...draftFromCall({ ...call, station: null }), what: 'A made-up fall' }
    expect(reportHeld(none, new Date('2026-12-01T10:00:00.000Z'))).toBe('refusal.WHERE_MISSING')
  })
})
