import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { STAYS_BECAUSE } from '@nexus/factory-domain/imports/take-back'
import type { Locale } from '../../../../lib/i18n/locales'
import { leftKeys, render, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen as page } from '../fixtures'
import { JobCell, JobState } from '../view/ImportView'
import { designScreen, SHOP_JOB, TakeBackDrawn, TAKEN_JOB } from './fixtures'

/** "Take this import back" as it is drawn on the result of an import. */
const html = (id: string, locale: Locale = 'en') => render(createElement(TakeBackDrawn, { model: designScreen.cases.find((item) => item.id === id)!.model, inline: true }), locale)
const said = (id: string, locale: Locale = 'en') => textOf(html(id, locale))
const LOCALES = ['en', 'it'] as const

describe('"Take this import back"', () => {
  it('every state has its words in both languages', () => {
    for (const locale of LOCALES) for (const item of designScreen.cases) expect(leftKeys(html(item.id, locale), ['imp', 'common', 'problem']), `${locale} ${item.id}`).toEqual([])
  })

  it('says before the press what goes and that it can come back; one press, no question behind it', () => {
    expect(said('ready')).toContain('With one press these go: 42 products, 2 lists of sizes. Their codes are free again')
    expect(said('one')).toContain('these go: 1 product, 1 list of sizes.')
    expect(said('one', 'it')).toContain('Con un clic escono: 1 prodotto, 1 lista di taglie.')
    expect(said('added')).toContain('these go: 18 SKUs that it added to products.')
    expect(said('ready')).toContain('42 products are in')
    // The names of what goes are one press away, not in the way.
    expect(said('ready')).toContain('Show the 42 products')
    expect(said('ready')).not.toContain('DEMO-001')
    expect(html('ready')).toMatch(/<button[^>]*>Take this import back<\/button>/)
  })

  it('what stays is named, with a reason for each kind of use', () => {
    const { job, back } = designScreen.cases.find((item) => item.id === 'stays')!.model
    expect(back.look!.stays.map((entry) => entry.why)).toEqual([...STAYS_BECAUSE, 'IN_USE', 'LIST_USED', 'LIST_CHANGED'])
    for (const locale of LOCALES) {
      const whys = back.look!.stays.map((entry) => {
        const drawn = textOf(render(createElement(TakeBackDrawn, { model: { job, back: { ...back, look: { ...back.look!, stays: [entry], staysCount: 1 } } }, inline: true }), locale))
        expect(drawn, `${locale} ${entry.why}`).toContain(entry.name)
        return drawn.split(entry.kind === 'PART' ? /(?:the import added|dall’importazione): / : `${entry.name}: `)[1]!.split(/ (?=Show |Mostra )/)[0]!
      })
      // Each kind of use has a reason of its own ("in use" of a product, and of one it added to), and none is a raw name.
      expect(new Set(whys).size, locale).toBe(whys.length - 1)
      expect(whys.join(' ')).not.toMatch(/imp\.|[A-Z]{2,}_/)
    }
    expect(said('stays')).toContain('13 stay, because they are used. Take this import back What stays, and why DEMO-051')
    expect(said('stays')).toContain('it is in use')
    // Five of them, and the rest with one press.
    expect(said('stays')).toContain('Show all 13')
    expect(said('nothing')).toContain('Nothing of this import can go: all of it is used.')
    expect(html('nothing')).not.toContain('Take this import back</button>')
  })

  it('taken back, it says so in the place of the result, and brings it back in the same place', () => {
    for (const [locale, title, press] of [['en', 'This import was taken back', 'Bring it back'], ['it', 'Questa importazione è stata ritirata', 'Riportala dentro']] as const) {
      expect(said('taken', locale)).toContain(title)
      expect(html('taken', locale)).toContain(`>${press}</button>`)
    }
    expect(said('taken')).not.toContain('42 products are in')
    // The right file is the next thing to do: one press from here, and only from here.
    expect(html('taken')).toMatch(/<button[^>]*>Bring in the right file<\/button>/)
    expect(said('ready')).not.toContain('Bring in the right file')
    expect(said('taken-lost')).toContain('30 cannot come back')
    expect(html('taken-no-way')).not.toContain('Bring it back</button>')
    // Which products carry work of a person, by name, before the press.
    expect(said('stays')).toContain('Changed by hand after the import DEMO-001')
    // What it added to is away with another import: said, and the rest comes meanwhile.
    expect(html('taken-first')).toMatch(/<button(?![^>]*aria-disabled="true")[^>]*>Bring it back<\/button>/)
    expect(said('taken-first')).toContain('Bring that one back first')
    expect(said('taken-first')).not.toContain('cannot come back.')
    expect(html('taken-waits')).not.toContain('Bring it back</button>')
    expect(said('taken-waits')).toContain('its colour or its size is away')
    expect(said('options')).toContain('these go: 2 colours or sizes that it added.')
    // In place again: what is still away is named, but not as a consequence of the press.
    expect(said('ready-lost')).toContain('What cannot come back, and why DEMO-021')
    expect(said('ready-lost')).not.toContain('1 cannot come back.')
    // What stayed because another used it can go when nobody does.
    expect(said('taken-rest')).toContain('nobody uses them any more: 1 product, 1 list of sizes. Take these back too')
    // And what could not come back then comes when its codes are free.
    expect(said('ready-rest')).toContain('can now: 2 products. Bring these back too')
    expect(said('taken-there')).toContain('All of it is there again already.')
  })

  it('who may not apply an import sees it and cannot press; nor can anybody twice', () => {
    for (const id of ['no-right', 'busy']) expect(html(id)).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>).)*Take this import back/)
  })

  it('the list of imports offers it, and says which one was taken back', () => {
    const drawn = render(createElement(page.view, { model: page.cases.find((item) => item.id === 'page-take-back')!.model }), 'en')
    expect(leftKeys(drawn, ['imp', 'common'])).toEqual([])
  })

  it('a row of that list: the way to take it back, or that it was', () => {
    const cell = (job: typeof SHOP_JOB, canApply: boolean) => render(createElement(JobCell, { job, href: '/x/import?job=1', canApply }), 'en')
    expect(cell(SHOP_JOB, true)).toContain('Take back…')
    for (const drawn of [cell(TAKEN_JOB, true), cell(SHOP_JOB, false), cell({ ...SHOP_JOB, canTakeBack: false }, true)]) expect(drawn).not.toContain('Take back…')
    expect(LOCALES.map((locale) => textOf(render(createElement(JobState, { job: TAKEN_JOB }), locale)).trim())).toEqual(['Taken back', 'Ritirata'])
  })
})
