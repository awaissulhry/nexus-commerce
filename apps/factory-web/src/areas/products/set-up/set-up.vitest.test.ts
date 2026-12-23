import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { leftKeys, render, textOf } from '../../../lib/record-thread/parts/testing'
import { TYPES } from '../settings/demo'
import { actions, designScreen, model } from './fixtures'
import { answersOf, classOf, codeOf, heldOf, hexOf, kindForm, kindPatch, sizesOf, wrongSizes, type Form } from './model'
import { SetUpView, type SetUpModel } from './view/SetUpView'

// A window draws in the page's body: here in place, so its words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** Product set-up: its rules (./model.ts) and the page as it is drawn. Every name is made up. */
const draw = (page: SetUpModel, locale: 'en' | 'it' = 'en') => render(createElement(SetUpView, { model: page, actions }), locale)
const says = (page: SetUpModel, locale: 'en' | 'it' = 'en') => textOf(draw(page, locale))

describe('what nobody has to type', () => {
  it('a code comes from the name; taken already: the next number', () => {
    expect(codeOf('Racing red', [])).toBe('RACING-RED')
    expect(codeOf('Città  più verde!', [])).toBe('CITTA-PIU-VERDE')
    expect(codeOf('Blue', ['BLUE', 'blue-2'])).toBe('BLUE-3')
    expect(codeOf('!!!', [])).toBe('NEW')
    expect(codeOf('A very long name of a colour that goes on', []).length).toBeLessThanOrEqual(24)
  })

  it('sizes and answers as somebody types them, each once', () => {
    expect(sizesOf('46, 48 50;50\n52')).toEqual(['46', '48', '50', '52'])
    expect(sizesOf('xs s M')).toEqual(['XS', 'S', 'M'])
    expect(wrongSizes('46, 4/8, ABCDEFGHIJKL')).toEqual(['4/8', 'ABCDEFGHIJKL'])
    expect(answersOf(' none, front , Front,front and back,')).toEqual(['none', 'front', 'front and back'])
  })

  it('a colour is six letters or numbers, with or without the #', () => {
    expect(hexOf('c81e1e')).toBe('#C81E1E')
    expect(hexOf(' #1A1A1A ')).toBe('#1A1A1A')
    for (const bad of ['', 'red', '#12345', '#GGGGGG']) expect(hexOf(bad), bad).toBeNull()
  })
})

describe('why the one button waits', () => {
  it('says the first thing that is missing, in words', () => {
    const list = (name: string, sizes: string): Form => ({ kind: 'LIST', scale: null, name, sizes })
    expect(heldOf(list('', '46'))).toBe('held.name')
    expect(heldOf(list('Children', ''))).toBe('held.sizes')
    expect(heldOf(list('Children', '1/2'))).toBe('held.wrongSize')
    expect(heldOf(list('Children', '120 130'))).toBeNull()
    expect(heldOf({ kind: 'COLOUR', colour: null, name: 'Rust', hex: '' })).toBe('held.hex')
    expect(heldOf({ kind: 'CHOICE', group: null, name: 'Slider', answers: '', typed: false })).toBe('held.answers')
    expect(heldOf({ kind: 'CHOICE', group: null, name: 'Name', answers: '', typed: true })).toBeNull()
    expect(heldOf({ kind: 'KIND', type: null, name: 'Suit', base: 'SUIT', scaleId: null, routeId: null, ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null } })).toBe('held.standard')
    expect(heldOf({ ...kindForm(null), name: 'Cap', base: 'OTHER' })).toBeNull()
  })

  it('a kind opens with what its products really take, and sends only what was changed: what comes from above is never written on it', () => {
    const child = TYPES.find((type) => type.own.defaultPpeCategory === null && type.effective.defaults.defaultPpeCategory.value === 'CATEGORY_II')!
    const form = kindForm(child)
    expect(form.ppe.ppeCategory).toBe('CATEGORY_II')
    expect(kindPatch(form)).toEqual({})
    expect(kindPatch({ ...form, name: 'Another name' })).toEqual({ name: 'Another name' })
    expect(kindPatch({ ...form, routeId: 'r1' })).toEqual({ routeTemplateId: 'r1' })
    expect(kindPatch({ ...form, ppe: { ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null } })).toEqual({ defaultPpeCategory: 'NOT_PPE', defaultPpeStandard: null, defaultPpeClass: null })
    // A new one says all of it.
    expect(kindPatch({ ...kindForm(null), name: ' Cap ' })).toEqual({ name: 'Cap', defaultSizeScaleId: null, routeTemplateId: null, defaultPpeCategory: 'NOT_PPE', defaultPpeStandard: null, defaultPpeClass: null })
  })

  it('a kind says its class as its products take it', () => {
    for (const type of TYPES) expect(classOf(type) === null).toBe(type.effective.defaults.defaultPpeCategory.value === null)
  })
})

describe('the page', () => {
  it.each(['en', 'it'] as const)('%s: every case has every word', (locale) => {
    for (const { id, model: page } of designScreen.cases) {
      expect(leftKeys(draw(page, locale), ['sizes', 'colours', 'choices', 'kinds', 'kind', 'held', 'window', 'said']), id).toEqual([])
      expect(says(page, locale), id).not.toContain('{')
    }
  })

  it('four cards; a plus in every list, a press on every thing', () => {
    const html = draw(model())
    for (const words of ['Sizes', 'Colours and logos', 'Choices the customer has', 'Kinds of product']) expect(textOf(html), words).toContain(words)
    expect(html).toContain('aria-label="Add a size to ')
    expect(html).toContain('aria-label="Add an answer to ')
    expect(textOf(html)).toContain('typed by the customer')
    expect(textOf(html)).toContain('2 more')
    for (const door of ['/products/sizes', '/products/colours?sets=active', '/products/colours?view=unused', '/products/options', '/products/settings']) expect(html, door).toContain(`href="/w/DEMO${door}"`)
  })

  it('a kind says its usual way: its ready route by name, or the normal one', () => {
    const text = says(model())
    expect(text).toContain('way “Gloves”')
    expect(text).toContain('normal way')
  })

  it('who may change nothing sees the lists: no plus, no new, no field', () => {
    const page = designScreen.cases.find((one) => one.id === 'reader')!.model
    const html = draw(page)
    expect(html).not.toContain('Add a size to ')
    for (const words of ['New list', 'New colour', 'New choice', 'New kind']) expect(textOf(html), words).not.toContain(words)
  })

  it('a thing that is open says who uses it, and can be taken off; a new one can not', () => {
    const list = says(designScreen.cases.find((one) => one.id === 'list')!.model)
    expect(list).toContain('5 products use it')
    expect(list).toContain('Demo race suit')
    expect(list).toContain('Take it off')
    expect(says(designScreen.cases.find((one) => one.id === 'new-list')!.model)).not.toContain('Take it off')
  })

  it('the ready routes are asked only by who may read them: no refused read behind the page of Sales', () => {
    expect(readFileSync(new URL('./SetUpPage.tsx', import.meta.url), 'utf8')).toMatch(/const seesRoutes = session\.permissions\.includes\('product\.routing\.view'\)[\s\S]+if \(seesRoutes\) readTemplates\(api\)/)
  })
})
