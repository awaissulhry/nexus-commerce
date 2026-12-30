import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ALONE_DOORS, ALONE_LIST, doorsAfter, doorsUpTo } from '@nexus/factory-domain/approvals/alone'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { AloneSettingView, type AloneSettingModel } from './view/AloneSettingView'
import { AloneView, type AloneModel } from './view/AloneView'

const drawn = (locale: 'en' | 'it', element: ReturnType<typeof createElement>): string =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['alone']), children: element } as never)).replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
const card = (locale: 'en' | 'it', model: Partial<AloneModel>): string => drawn(locale, createElement(AloneView, { model: { says: 'SWITCH', busy: false, problem: null, code: { open: false, busy: false, problem: null }, ...model } }))
const setting = (locale: 'en' | 'it', model: Partial<AloneSettingModel>, press = true): string => drawn(locale, createElement(AloneSettingView, { model: { on: null, offSince: null, others: false, busy: false, problem: false, ...model }, ...(press ? { onOff: () => undefined } : {}) }))

describe('a person who is alone, stopped by their own ask', () => {
  it('reads the rule in one sentence, what it never covers, and one press', () => {
    expect(card('en', {})).toContain('While you are the only person who may say yes, you may say yes to your own ask. It stops by itself when a second person can.')
    expect(card('en', {})).toContain('For protective clothing a second person is always needed.')
    expect(card('it', {})).toContain('Per l’abbigliamento protettivo serve sempre una seconda persona.')
    expect(card('it', {})).toContain('Attiva')
  })
  it('switched on: the yes is theirs, and what the history will say; no press', () => {
    expect(card('en', { says: 'MAY' })).toContain('this yes is yours')
    expect(card('en', { says: 'MAY' })).not.toContain('Switch on')
  })
  it('names the worker of their own name, the company and the plant, ticked only when there is no doubt', () => {
    const worker = { id: 'w1', name: 'Ada Sola', site: 'Made-up plant', me: true }
    const shown = card('en', { company: 'Made-up S.r.l.', workers: [worker] })
    expect(shown).toContain('The worker Ada Sola of Made-up S.r.l. (Made-up plant) is me')
    expect(shown).toContain('the program counts you as two people')
    expect(card('it', { company: 'Made-up S.r.l.', workers: [worker] })).toContain('L’operatore Ada Sola di Made-up S.r.l. (Made-up plant) sono io')
  })
  it('switched on already: only the question who they are is left', () => {
    const shown = card('en', { on: true, workers: [{ id: 'w1', name: 'Ada Sola', site: 'Made-up plant', me: true }] })
    expect(shown).toContain('Are you this worker too?')
    expect(shown).toContain('Yes, it is me')
    expect(shown).not.toContain('Switch on')
  })
  it('says by name what it opens, before the press: every door, the bank account among them; and only the new ones when the list grew', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale].alone!
      const all = card(locale, { opens: doorsUpTo(ALONE_LIST) })
      for (const door of Object.keys(ALONE_DOORS)) {
        expect(words[`door.${door}`], `${locale} ${door}`).toBeTruthy()
        expect(all, `${locale} ${door}`).toContain(words[`door.${door}`]!)
      }
    }
    const grown = card('en', { on: true, opens: doorsAfter(1) })
    expect(grown).toContain('It opens more now')
    expect(grown).toContain('Yes, these too')
    expect(grown).toContain('new bank account')
    expect(grown).not.toContain('the last check and the release')
  })
  it('protective clothing: says that a second person is needed all the same, and offers no press', () => {
    expect(card('en', { says: 'PROTECTS' })).toContain('A second person is needed here, also when you are alone')
    expect(card('en', { says: 'PROTECTS' })).not.toContain('Switch on')
    expect(card('it', { says: 'PROTECTS' })).toContain('Qui serve una seconda persona')
  })
  it('a press that did not go through says so', () => {
    expect(card('en', { problem: 'problem.lost' })).toContain('nothing is done twice')
  })
})

describe('the company page', () => {
  it('says since when and by whom, that a second person is there, and the way back', () => {
    const shown = setting('en', { on: { since: '29 Dec 2026', by: 'Made-up Owner' }, others: true })
    expect(shown).toContain('On since 29 Dec 2026, by Made-up Owner.')
    expect(shown).toContain('A second person can say yes now')
    expect(shown).toContain('Switch off')
  })
  it('off: no press to switch off, and since when', () => {
    expect(setting('it', { offSince: '29 dic 2026' })).toContain('Spento dal 29 dic 2026')
    expect(setting('it', {})).not.toContain('Spegni')
  })
  it('who does not keep the settings reads it and has no press', () => {
    expect(setting('en', { on: { since: '29 Dec 2026', by: null } }, false)).not.toContain('Switch off')
  })
})
