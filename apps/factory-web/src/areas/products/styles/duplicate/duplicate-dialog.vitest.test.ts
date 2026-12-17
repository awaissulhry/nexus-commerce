import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { demoDuplicated, demoOffer } from '../demo/fixtures'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { draftFor, type DuplicateModel } from './duplicate-model'
import { DuplicateDialog } from './view/DuplicateDialog'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place.
vi.mock('../../../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/** Session 2 PR 4 — the copy of a product leaves the colours made for one customer behind: its window says so before and after. Made-up data. */
const draw = (over: Partial<DuplicateModel>, ofCustomers: number, locale: (typeof LOCALES)[number]): string => {
  const value = demoOffer({ ofCustomers })
  const model: DuplicateModel = { source: value.source, offer: { status: 'ready', value }, draft: draftFor(value), busy: false, problem: null, refused: [], done: null, ...over }
  return textOf(render(createElement(DuplicateDialog, { model, can: { manage: true }, prefix: '/it' }), locale))
}
const said = (locale: (typeof LOCALES)[number], key: string, count: number) => CATALOGUE[locale].products![`duplicate.${key}`]!.replace('{count}', String(count))

describe('colours made for one customer', () => {
  it('are said before the copy, with how many; a product without one says nothing of it', () => {
    for (const locale of LOCALES) {
      expect(draw({}, 2, locale)).toContain(said(locale, 'customerColourways_other', 2))
      expect(draw({}, 1, locale)).toContain(said(locale, 'customerColourways_one', 1))
      expect(draw({}, 0, locale)).not.toMatch(/one customer|solo cliente/)
    }
  })
  it('are said after it, among what was left out', () => {
    const done = { ...demoDuplicated(), notes: ['2 colourway(s) made for one customer are not copied.'] }
    for (const locale of LOCALES) expect(draw({ done }, 2, locale)).toContain(said(locale, 'note.customerColourways_other', 2))
  })
})
