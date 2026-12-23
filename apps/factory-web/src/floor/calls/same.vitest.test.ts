import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { HelpCall } from '../tasks/help/api'
import { sameQuestionOf, type SamePersonModel, type SameQuestion } from './same'
import { SamePerson } from './view/SamePerson'

/** Two open calls for a person hurt of one caller: only they can say if it is one person, and no answer closes nothing. */
const T0 = Date.UTC(2026, 11, 23, 8)
const call = (id: string, minutes: number, where: string | null, extra: object = {}) =>
  ({ id, type: { id: 't', code: 'SAFETY' }, sentAt: new Date(T0 + minutes * 60_000).toISOString(), where, comers: [], ...extra }) as unknown as HelpCall
const X = call('x', 0, 'SEW-01 · Sewing 1')
const Y = call('y', 3, 'Packing')

describe('where is the hurt person?', () => {
  it('only the card of the newest call asks, about the one before it; never of another kind of call', () => {
    expect(sameQuestionOf([X, Y], 'y')).toMatchObject({ newerId: 'y', earlierId: 'x', place: 'SEW-01 · Sewing 1', samePlace: false, somebodyThere: false })
    expect(sameQuestionOf([X, Y], 'x')).toBeNull()
    expect(sameQuestionOf([Y], 'y')).toBeNull()
    expect(sameQuestionOf([call('m', 1, 'Packing', { type: { id: 'm', code: 'MACHINE' } }), Y], 'y')).toBeNull()
  })

  it('"another person" is not asked again; the next one before it is', () => {
    const Z = call('z', 5, 'Cutting')
    expect(sameQuestionOf([X, Y, Z], 'z')).toMatchObject({ earlierId: 'y' })
    expect(sameQuestionOf([X, Y, Z], 'z', new Set(['z:y']))).toMatchObject({ earlierId: 'x' })
    expect(sameQuestionOf([X, Y, Z], 'z', new Set(['z:y', 'z:x']))).toBeNull()
  })

  it('somebody stands at the first place, or both say the same place: it knows', () => {
    expect(sameQuestionOf([call('x', 0, 'SEW-01 · Sewing 1', { comers: [{ by: null, at: X.sentAt, here: X.sentAt }] }), Y], 'y')).toMatchObject({ somebodyThere: true })
    expect(sameQuestionOf([call('x', 0, 'Packing'), Y], 'y')).toMatchObject({ samePlace: true })
    expect(sameQuestionOf([call('x', 0, null), call('y', 3, null)], 'y')).toMatchObject({ samePlace: false, place: null })
  })
})

describe('the question on the card', () => {
  const question: SameQuestion = { newerId: 'y', earlierId: 'x', place: 'SEW-01 · Sewing 1', sentAt: X.sentAt, samePlace: false, somebodyThere: false }
  const draw = (model: Partial<SamePersonModel>, online = true, locale: 'en' | 'it' | 'ur' = 'en') =>
    renderToString(
      createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-calls', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale, children: createElement(SamePerson, { online, now: T0 + 4 * 60_000, model: { question, closed: null, state: null, onAnswer: () => undefined, onAgain: () => undefined, ...model } }) })),
    ).replace(/<!-- -->/g, '')

  it('three answers that say the place', () => {
    const html = draw({})
    expect(html).toMatch(/You called before, from SEW-01 · Sewing 1: 4 min ago\.[^]*Where is the hurt person\?[^]*They are here now[^]*They are still at SEW-01 · Sewing 1[^]*It is another person/)
  })

  it('from the same place only whether it is one person; while somebody stands there that call is not closed from here', () => {
    const same = draw({ question: { ...question, samePlace: true } })
    expect(same).toMatch(/You called from here before[^]*Is it the same person\?[^]*Yes, the same person[^]*It is another person/)
    expect(same).not.toContain('still at')
    const there = draw({ question: { ...question, somebodyThere: true } })
    expect(there).toMatch(/Somebody is with a hurt person at SEW-01 · Sewing 1\. Both calls stay\.[^]*They are still at/)
    expect(there).not.toContain('They are here now')
  })

  it('without network an answer that closes a call is held and says why; "another person" is not', () => {
    const html = draw({}, false)
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(html).toContain('No network: say it when the network is back. Both calls stay.')
  })

  it('after an answer one press brings the closed call back', () => {
    expect(draw({ question: null, closed: { id: 'x', place: 'SEW-01 · Sewing 1' } })).toContain('Not right: call again for SEW-01 · Sewing 1')
    expect(draw({ question: null })).toBe('')
  })

  it.each(['en', 'it', 'ur'] as const)('in %s no word is a key', (locale) => {
    for (const model of [{}, { question: { ...question, samePlace: true } }, { question: { ...question, place: null, somebodyThere: true } }, { question: null, closed: { id: 'x', place: null } }]) expect(draw(model, false, locale)).not.toMatch(/(?:^|[\s>"])(?:same|alone|place|since)\.[a-zA-Z]+/)
  })
})
