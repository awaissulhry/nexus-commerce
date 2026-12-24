import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { HelpCall } from '../tasks/help/api'
import { leaveQuestion, rangElsewhere, sameQuestionOf as questionOf, saidAnother, type SamePersonModel, type SameQuestion } from './same'
import { SameAnswers, SamePerson } from './view/SamePerson'

/** Two open calls for a person hurt of one caller: only they can say if it is one person, and no answer closes nothing. */
const T0 = Date.UTC(2026, 11, 23, 8)
const call = (id: string, minutes: number, where: string | null, extra: object = {}) =>
  ({ id, type: { id: 't', code: 'SAFETY' }, sentAt: new Date(T0 + minutes * 60_000).toISOString(), where, comers: [], ...extra }) as unknown as HelpCall
/** Ten minutes after the first of them. */
const sameQuestionOf = (open: readonly HelpCall[], shown: string | null, answered?: ReadonlySet<string>, minutes = 10) => questionOf(open, shown, answered, T0 + minutes * 60_000)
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

  it('an old one (half an hour without a sign of life) is another accident, or nobody can say it any more: it is not asked about', () => {
    expect(sameQuestionOf([X, call('y', 29, 'Packing')], 'y', undefined, 29)).toMatchObject({ earlierId: 'x' })
    expect(sameQuestionOf([X, call('y', 31, 'Packing')], 'y', undefined, 31)).toBeNull()
    expect(sameQuestionOf([call('x', 0, 'SEW-01 · Sewing 1', { aliveAt: Y.sentAt }), call('y', 31, null)], 'y', undefined, 31)).toMatchObject({ earlierId: 'x' })
    expect(sameQuestionOf([call('x', 0, 'SEW-01 · Sewing 1', { old: true }), Y], 'y')).toBeNull()
  })
})

describe('a press that only rang a call of before', () => {
  const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString()
  const rung = (extra: object) => call('x', 0, 'SEW-01 · Sewing 1', { pressedAt: at(5), station: { id: 's1' }, saidPlace: null, ...extra })
  const press = { callId: 'x', another: false }
  const tablet = (id: string) => ({ station: { id }, place: null }) as never
  const phone = (place: string | null) => ({ station: null, place }) as never
  it('sent from another place, or from one that nobody can compare: it is asked if it is the same person', () => {
    expect(rangElsewhere(rung({}), press, phone(null))).toBe(true)
    expect(rangElsewhere(rung({}), press, phone('Sewing'))).toBe(true)
    expect(rangElsewhere(rung({}), press, tablet('s2'))).toBe(true)
    expect(rangElsewhere(rung({ saidPlace: { name: 'Packing' } }), press, phone(null))).toBe(true)
    expect(rangElsewhere(rung({ saidPlace: { name: null } }), press, tablet('s1'))).toBe(true)
  })
  it('not at the very same station, not on a phone that knew no place both times, not for the press that made the call, not for "another person"', () => {
    expect(rangElsewhere(rung({}), press, tablet('s1'))).toBe(false)
    expect(rangElsewhere(rung({ saidPlace: { name: null } }), press, phone(null))).toBe(false)
    expect(rangElsewhere(rung({ pressedAt: at(0) }), press, phone(null))).toBe(false)
    expect(rangElsewhere(rung({}), { ...press, another: true }, phone(null))).toBe(false)
    expect(rangElsewhere(rung({}), { ...press, callId: 'z' }, phone(null))).toBe(false)
    expect(rangElsewhere(rung({}), null, phone(null))).toBe(false)
  })
})

describe('the question on the card', () => {
  const question: SameQuestion = { key: 'y:x', newerId: 'y', earlierId: 'x', place: 'SEW-01 · Sewing 1', sentAt: X.sentAt, samePlace: false, somebodyThere: false }
  /** On the card, where the window was closed without an answer. */
  const draw = (model: Partial<SamePersonModel>, online = true, locale: 'en' | 'it' | 'ur' = 'en', where = false) =>
    renderToString(
      createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-calls', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale, children: createElement(SameAnswers, { online, where, onSame: () => undefined, onBack: () => undefined, now: T0 + 4 * 60_000, model: { question, closed: null, state: null, onAnswer: () => undefined, onAgain: () => undefined, ...model } }) })),
    ).replace(/<!-- -->/g, '')

  it('first whether it is the same person: two big answers, whatever is known of the places; none of them closes a call, so none needs a network', () => {
    for (const one of [question, { ...question, somebodyThere: true }, { ...question, place: null }]) {
      const html = draw({ question: one }, false)
      expect(html).toMatch(/You called before[^]*Is it the same person\?[^]*It is another person[^]*Yes, the same person/)
      expect(html.match(/<button/g)).toHaveLength(2)
      expect(html).not.toMatch(/still at|aria-disabled="true"|No network|Both calls stay/)
    }
  })

  it('then where they are now: they may have walked on, so "yes" alone sends nobody to the place of before', () => {
    const html = draw({}, true, 'en', true)
    expect(html).toMatch(/You called before, from SEW-01 · Sewing 1: 4 min ago\.[^]*Where is the hurt person\?[^]*They are here now[^]*They are still at SEW-01 · Sewing 1[^]*Back/)
    expect(html.match(/<button/g)).toHaveLength(3)
    expect(draw({ question: { ...question, place: null } }, true, 'en', true)).toContain('They are where I called before')
    const there = draw({ question: { ...question, somebodyThere: true } }, true, 'en', true)
    expect(there).toMatch(/Somebody is with a hurt person at SEW-01 · Sewing 1\. Both calls stay\.[^]*They are still at/)
    expect(there).not.toContain('They are here now')
  })

  it('a wrong tap on "Yes" has a way back to "It is another person": it says nothing to anybody, so it needs no network', () => {
    let backs = 0
    const model = { question, closed: null, state: null, onAnswer: () => expect.unreachable(), onAgain: () => undefined } as unknown as SamePersonModel
    const drawn = (online: boolean, state: SamePersonModel['state'] = null) => {
      let back: { heldReason?: string | null; onClick: () => void } | null = null
      const Probe = () => {
        const seek = (node: unknown): void => {
          if (Array.isArray(node)) return node.forEach(seek)
          const props = (node as { props?: { children?: unknown; variant?: string } } | null)?.props
          if (props?.variant === 'quiet') back = props as unknown as typeof back
          if (props) seek(props.children)
        }
        const tree = SameAnswers({ model: { ...model, state }, online, where: true, onSame: () => undefined, onBack: () => void (backs += 1), now: T0 + 4 * 60_000 })
        seek(tree)
        return tree
      }
      renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-calls', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(Probe) } as never)))
      return back as unknown as { heldReason?: string | null; onClick: () => void }
    }
    drawn(false).onClick()
    expect([backs, drawn(false).heldReason, drawn(true, 'busy').heldReason]).toEqual([1, null, 'One moment.'])
  })

  it('from the same place only whether it is one person; while somebody stands there that call is not closed from here', () => {
    const same = draw({ question: { ...question, samePlace: true } })
    expect(same).toMatch(/You called from here before[^]*Is it the same person\?[^]*It is another person[^]*Yes, the same person/)
    expect(same).not.toContain('still at')
    const there = draw({ question: { ...question, samePlace: true, somebodyThere: true } })
    expect(there).toMatch(/It is another person[^]*Both calls stay\./)
    expect(there).not.toContain('Yes, the same person')
  })

  it('a press that only rang the call of another place: whether it is the same person, with the place of that call; no answer needs a network', () => {
    const html = draw({ question: { ...question, newerId: 'x', samePlace: true, rang: true } }, false)
    expect(html).toMatch(/You called before, from SEW-01 · Sewing 1: 4 min ago\.[^]*Is it the same person\?[^]*It is another person[^]*Yes, the same person/)
    expect(html).not.toContain('aria-disabled="true"')
  })

  it('without network an answer that closes a call is held and says why; "another person" is not', () => {
    const html = draw({}, false, 'en', true)
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(html).toContain('No network: say it when the network is back. Both calls stay.')
    expect(draw({ question: { ...question, samePlace: true } }, false).match(/aria-disabled="true"/g)).toHaveLength(1)
  })

  it('after an answer one press brings the closed call back', () => {
    expect(draw({ question: null, closed: { id: 'x', place: 'SEW-01 · Sewing 1' } })).toContain('Not right: call again for SEW-01 · Sewing 1')
    expect(draw({ question: null })).toBe('')
  })

  it('it comes in a window over everything; closed without an answer it stands on the card, on every page; "Call again" asks on the card only', () => {
    const shows = (one: SameQuestion) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-calls', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(SamePerson, { online: true, number: '1122', model: { question: one, closed: null, state: null, onAnswer: () => undefined, onAgain: () => undefined } }) }))).includes('fw-call-same')
    expect(shows(question)).toBe(false)
    leaveQuestion(question)
    expect([shows(question), shows({ ...question, key: 'y:w' })]).toEqual([true, false])
    expect(shows({ ...question, key: 'x:5', rang: true, quiet: true })).toBe(true)
  })

  it('a press that said "another person" itself is not asked about', () => {
    const items = [{ payload: { code: 'SAFETY', another: true }, result: { id: 'y' } }, { payload: { code: 'SAFETY' }, result: { id: 'z' } }, { payload: { another: true }, result: null }]
    expect([saidAnother(items, 'y'), saidAnother(items, 'z'), saidAnother(items, null)]).toEqual([true, false, false])
  })

  it.each(['en', 'it', 'ur'] as const)('in %s no word is a key', (locale) => {
    for (const model of [{}, { question: { ...question, samePlace: true } }, { question: { ...question, place: null, somebodyThere: true } }, { question: null, closed: { id: 'x', place: null } }]) for (const where of [false, true]) expect(draw(model, false, locale, where)).not.toMatch(/(?:^|[\s>"])(?:same|alone|place|since)\.[a-zA-Z]+/)
  })
})
