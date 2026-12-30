import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { ToldCard } from './basket/help/view/ToldCard'
import { ForYouList } from './basket/home/view/ForYouList'
import { hasNoJob, isNews, recordsNothing, sameRights } from './rights-now'
import { designScreen as homeCases } from './home/fixtures'
import { designScreen as noticeCases } from './notice/fixtures'

/** The first day of a worker: what the tablet and the own phone say while the office has not finished, and that it is true. */

const LANGUAGES = ['en', 'it'] as const
const draw = (element: Parameters<typeof renderToString>[0], language: (typeof LANGUAGES)[number], lists: readonly string[]) => renderToString(createElement(I18nProvider, { locale: language, messages: messagesFor(language, lists) }, element))
const said = (language: 'en' | 'it' | 'ur', list: string, key: string) => messagesFor(language, [list])[list]![key]!

describe('nobody chose this person\'s job yet', () => {
  it('that is a person without any right; signed out is not', () => {
    expect(hasNoJob({ permissions: [], pinMustChange: false })).toBe(true)
    expect(hasNoJob({ permissions: ['floor.work'], pinMustChange: false })).toBe(false)
    // a new PIN first: the server gives no right until it is chosen
    expect(hasNoJob({ permissions: [], pinMustChange: true })).toBe(false)
    expect(hasNoJob(null)).toBe(false)
  })

  it('another job is seen whatever the order the rights come in', () => {
    expect(sameRights(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(sameRights(['a'], ['a', 'b'])).toBe(false)
    expect(sameRights(['a', 'c'], ['a', 'b'])).toBe(false)
    expect(isNews({ permissions: ['a'], workNames: 'STATION' }, { permissions: ['a'], workNames: 'WORKER' })).toBe(true)
    expect(isNews({ permissions: ['a'], workNames: 'WORKER' }, { permissions: ['a'], workNames: 'WORKER' })).toBe(false)
  })

  for (const language of LANGUAGES) {
    it(`${language}: Home and the letter say who chooses it, and never that the server does not answer`, () => {
      for (const { cases, view } of [homeCases, noticeCases] as const) {
        const model = cases.find((entry) => entry.id === 'no-job')!.model
        const html = draw(createElement(view as unknown as ComponentType<{ model: unknown }>, { model }), language, ['floor', 'ds-words'])
        expect(html).toContain(said(language, 'floor', 'home.noJob.title'))
        expect(html).not.toContain(said(language, 'floor', 'notice.unavailable.body'))
        expect(html).not.toContain(said(language, 'floor', 'home.empty.body'))
      }
    })
  }
})

describe('where a record names no person', () => {
  const device = { id: 'd', name: 'Made-up', station: null, mode: 'PHONE' as const }

  it('the own phone records nothing there; it does where people are named, and a tablet has its station', () => {
    expect(recordsNothing({ workNames: 'STATION', device })).toBe(true)
    expect(recordsNothing({ workNames: 'WORKER', device })).toBe(false)
    expect(recordsNothing({ workNames: 'STATION', device: { ...device, mode: 'STATION', station: { id: 's', code: 'S-1', name: 'One', workCentreKind: 'SEWING' } } })).toBe(false)
    // an older server does not say what it writes: nothing is claimed
    expect(recordsNothing({ device })).toBe(false)
  })

  it('a solved problem and an answer are of the place there: whoever stands at the tablet now may not have called', () => {
    const line = (kind: 'SOLVED' | 'ANSWER', named: boolean | undefined) => ({ kind, bundleId: `bnd-${kind}`, code: 'B-0405', words: '', at: '2026-11-30T09:00:00.000Z', picture: null, call: { callId: `call-${kind}`, typeCode: 'MACHINE', state: 'SOLVED', minutes: 0, escalated: false, ...(named === undefined ? {} : { named }) } })
    const list = (named: boolean | undefined) => draw(createElement(ForYouList, { items: [line('SOLVED', named), line('ANSWER', named)], onOpen: () => undefined }), 'it', ['floor', 'floor-basket', 'floor-help2', 'ds-words'])
    for (const kind of ['SOLVED', 'ANSWER']) {
      expect(list(false)).toContain(said('it', 'floor-basket', `itemHere.${kind}`))
      expect(list(false)).not.toContain(said('it', 'floor-basket', `item.${kind}`))
      expect(list(true)).toContain(said('it', 'floor-basket', `item.${kind}`))
      // an older server does not say it
      expect(list(undefined)).toContain(said('it', 'floor-basket', `item.${kind}`))
    }
  })
})

describe('"I need my leader" went out', () => {
  const card = (heard: Parameters<typeof ToldCard>[0]['heard']) => draw(createElement(ToldCard, { name: 'Capo squadra', heard, onMistake: () => undefined, onClose: () => undefined }), 'it', ['floor', 'floor-help2', 'floor-calls', 'ds-words'])

  it('nobody has it on a screen: it says so, and what to do; somebody has it: no alarm', () => {
    expect(card({ at: 'FLOOR', now: false, names: [] })).toContain(said('it', 'floor-calls', 'heard.nobody'))
    expect(card({ at: 'FLOOR', now: true, names: [] })).not.toContain(said('it', 'floor-calls', 'heard.nobody'))
    expect(card(null)).not.toContain(said('it', 'floor-calls', 'heard.nobody'))
  })
})
