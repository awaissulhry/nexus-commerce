import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { LabelAsk } from './api'
import { askLines, askRightsOf, chosenLanguages, labelProblems, labelsHref, makerDoor, mayMakeLabel, missingKeys, pressSaid, STANDARD_LABEL_NS } from './model'
import { StandardLabelView, type StandardLabelModel } from './view/StandardLabelView'

/** "Make the standard label": who gets the button, and what is said when a fact of the product is missing. */
const refused = (kind: 'conflict' | 'forbidden' | 'invalid', paths: readonly string[] = []) => new ApiError(kind, 409, 'invalid_state', 'The label cannot be made yet.', null, paths.map((path) => ({ path, message: path })))

describe('the standard label of a product', () => {
  it('names what is missing, each thing once', () => {
    expect(labelProblems(refused('conflict', ['makerName', 'makerAddress']))).toEqual(['makerName'])
    expect(labelProblems(refused('conflict', ['makerAddress', 'style/ppeClass']))).toEqual(['makerAddress', 'ppeClass'])
    expect(labelProblems(refused('conflict', ['composition/0/fibres']))).toEqual(['other'])
    expect(labelProblems(refused('conflict'))).toEqual(['started'])
    expect(labelProblems(refused('forbidden'))).toEqual(['forbidden'])
    expect(labelProblems(new Error('no answer'))).toEqual(['failed'])
  })

  const view = (extra: Partial<StandardLabelModel>, locale: 'en' | 'it' = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [STANDARD_LABEL_NS]) }, createElement(StandardLabelView, { model: { may: true, busy: false, problems: [], door: { key: 'open', href: labelsHref('/w/SEED', 'style-1') }, ...extra }, onMake: () => undefined })))

  it('is one button for who keeps the labels; anybody else reads who makes it', () => {
    expect([mayMakeLabel(['compliance.labels.manage']), mayMakeLabel(['quality.garments.release'])]).toEqual([true, false])
    expect(view({})).toContain('Make the standard label')
    expect(view({}, 'it')).toContain('Crea l&#x27;etichetta standard')
    expect(view({ may: false })).not.toContain('<button')
    expect(view({ may: false })).toContain('Who keeps the labels makes it')
  })

  it('a label that cannot be made says why, with the way to its page', () => {
    const html = view({ problems: ['makerAddress'] })
    expect(html).toContain('The maker&#x27;s address is missing')
    expect(html).toContain('href="/w/SEED/compliance/labels?new=1&amp;style=style-1"')
  })

  const ASKS: LabelAsk[] = [
    { kind: 'MEASURES', scaleId: 'scale-1', sizes: ['50', '52'], usual: true },
    { kind: 'PAPER', paper: 'DECLARATION_OF_CONFORMITY', languages: ['it'] },
    { kind: 'PAPER', paper: 'USER_INFORMATION', languages: ['en', 'it'] },
    { kind: 'CERTIFICATE' },
    { kind: 'PRINTER_TOO_SMALL', siteId: 'site-1', site: 'Plant', printer: { id: 'p-1', code: 'LBL-1', widthMm: 100, heightMm: 50 }, label: { widthMm: '50', heightMm: '80' } },
    { kind: 'NO_PRINTER', siteId: 'site-2', site: 'Second plant' },
    { kind: 'MEASURES_TO_CHECK', scaleId: 'scale-1', sizes: ['44', '46'] },
  ]
  const every = askRightsOf(['product.styles.manage', 'print.manage', 'compliance.declarations.manage', 'compliance.certificates.manage'])
  const words = (html: string) => html.replaceAll('&#x27;', "'").replaceAll('&amp;', '&')

  it('says before the press everything the print and the release will ask, each with its button', () => {
    const html = words(view({ asks: askLines(ASKS, '/w/SEED', 'style-1', every) }))
    for (const line of ['Body measures for the sizes 50 and 52.', 'The EU declaration in Italian.', 'The paper for the user in English and Italian.', 'A certificate for every colour and size.', 'Bigger labels at Plant. The printer LBL-1 holds 100 × 50 mm, this label is 50 × 80 mm.', 'A label printer at Second plant.', 'The sizes 44 and 46 have the usual body measures for men, and nobody has looked at them yet: no label prints before.']) expect(html).toContain(line)
    for (const href of ['/w/SEED/compliance/declarations?new=1&style=style-1&newKind=DECLARATION_OF_CONFORMITY&lang=it', '/w/SEED/admin/devices?mode=printers&change=p-1', '/w/SEED/admin/devices?mode=printers&new=printer&site=site-2', '/w/SEED/products/sizes/scale-1']) expect(html).toContain(`href="${href}"`)
    // The usual measures are written right here, in one press; measures of another list open their list.
    expect(html).toContain('Fill in the usual ones for men')
    expect(askLines([{ kind: 'MEASURES', scaleId: 'scale-1', sizes: ['38'], usual: false }], '/w/SEED', 'style-1', every)[0]!.act).toEqual({ do: 'sizes', href: '/w/SEED/products/sizes/scale-1' })
    // Who may not do it reads it, without a button that would say no.
    expect(askLines(ASKS, '/w/SEED', 'style-1', askRightsOf([])).some((line) => line.act)).toBe(false)
    expect(words(view({ asks: askLines(ASKS, '/w/SEED', 'style-1', every) }, 'it'))).not.toMatch(/ask\.|do\.|\{\w+\}/)
  })

  it('in a list of the page everything is a line of that list: the missing label first, each other thing once, with one button', () => {
    const html = words(view({ line: 'This order was started without a garment label.', asks: askLines(ASKS.filter((ask) => ask.kind !== 'PAPER'), '/w/SEED', 'style-1', every), fillFailed: true }))
    expect(html.startsWith('<li')).toBe(true)
    expect(html).not.toMatch(/<ul|To print and release, it also needs/)
    const lines = html.split('</li>').filter(Boolean)
    expect(lines).toHaveLength(6)
    expect(lines[0]).toContain('This order was started without a garment label.')
    for (const line of lines) expect(line.match(/<button|<a /g) ?? [], line).toHaveLength(1)
    // An act that did not go is said on its own line.
    expect(lines[1]).toContain('The measures were not written.')
    expect(words(view({ may: false, line: 'No label.' }))).toMatch(/^<li[^>]*>.*No label\..*Who keeps the labels makes it/)
  })

  it('says in which languages it prints and why; what the law of the country may ask is the person\'s own choice', () => {
    const languages = { print: ['en', 'it'], from: 'PAPERS', added: [{ language: 'it', country: 'IT' }], law: [{ language: 'de', country: 'DE' }] }
    const html = words(view({ languages, extra: new Set() }))
    for (const line of ['It prints in English and Italian.', 'Italian is on it because the goods go to Italy.', 'The goods go to Germany. The law there may ask German too.', 'Print it in German too']) expect(html).toContain(line)
    expect(words(view({ languages, extra: new Set(['de']) }))).toContain('It prints in English, Italian, and German.')
    expect(chosenLanguages({ languages }, new Set())).toBeUndefined()
    expect(chosenLanguages({ languages }, new Set(['de']))).toEqual(['en', 'it', 'de'])
  })

  it('one press for every product of the order that has none', () => {
    expect(view({ products: 3 })).toContain('Make the standard label for 3 products')
    expect(missingKeys(['makerAddress', 'style/ppeClass'])).toEqual(['makerAddress', 'ppeClass'])
  })

  it('leads to the maker\'s own address: our company\'s, or the customer\'s whose brand it is', () => {
    const every = ['companies.manage', 'parties.view']
    expect(makerDoor(['makerName'], { kind: 'COMPANY', id: 'c-1' }, '/w/OS', every)).toEqual({ key: 'maker.company', href: '/w/OS/admin/companies/c-1?tab=legal&field=address' })
    expect(makerDoor(['makerAddress'], { kind: 'PARTY', id: 'p-1' }, '/w/OS', every)).toEqual({ key: 'maker.party', href: '/w/OS/sales/customers/p-1?tab=people' })
    expect(makerDoor(['ppeClass'], null, '/w/OS', every)).toBeNull()
    expect(makerDoor(['makerName'], { kind: 'COMPANY', id: 'c-1' }, '/w/OS', [])).toBeNull()
  })

  it('after the press: how many have their label now, and each that has none yet with why', () => {
    const other = (name: string, missing: string[] | null) => ({ styleId: name, code: name, name, made: missing === null, missing: missing ?? [] })
    expect(pressSaid({ others: [] })).toEqual({ count: 1, open: [] })
    expect(pressSaid({ others: [other('Trousers', null), other('Gloves', ['makerAddress', 'style/ppeClass']), other('Vest', ['composition/colours']), other('Boots', [])] })).toEqual({
      count: 2,
      open: [{ name: 'Gloves', why: ['makerAddress', 'ppeClass'] }, { name: 'Vest', why: ['colours'] }, { name: 'Boots', why: ['started'] }],
    })
    // Every key it may say has its words, in both languages.
    for (const locale of ['en', 'it'] as const) expect(words(view({ problems: ['colours', 'started', 'other'] }, locale))).not.toContain('problem.')
  })
})
