import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { LOCALES } from '../../../../lib/i18n/locales'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { STYLE_ID } from '../_demo/fixtures'
import type { Order } from '../api'
import { designScreen } from './fixtures'
import type { LinesTabModel } from './lines-tab-model'
import type { OrderRecordModel } from './record-model'
import { LinesTab } from './view/LinesTab'

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place (Review and save is one).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

/**
 * F-OL-10 (Order LINES lane): SCR-039 shows the new Lines tab for every reader and state the lead asked for — Sales (no money),
 * Read-only (no box, no button), 375, a partly shipped order (held in words), two people (the banner and Keep mine / Take
 * theirs), Review and save with the tick on and off. Each case is drawn here as the tab alone. Every name and number is made up.
 */

const caseOf = (id: string) => {
  const item = (designScreen as DesignScreen<unknown>).cases.find((entry) => entry.id === id)
  expect(item, id).toBeDefined()
  return (item!.model as { record: OrderRecordModel }).record
}
const drawTab = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
  const record = caseOf(id)
  return render(createElement(LinesTab, { order: (record.order as { value: Order }).value, model: record }), locale)
}

describe('F-OL-10: the Lines cases of SCR-039', () => {
  it('every asked case is there, each once', () => {
    const ids = designScreen.cases.map((item) => item.id)
    for (const id of ['lines-sales', 'lines-read-only', 'lines-phone', 'lines-partly-shipped', 'lines-moved', 'lines-review', 'lines-review-tick-off']) expect(ids.filter((entry) => entry === id), id).toHaveLength(1)
  })

  // Session 2 PR 4, G3: which leather a new line is in decides its price.
  it('Review waits until the leathers of a new line\'s product are read; without them the line goes with its words', () => {
    const record = caseOf('lines-changing')
    const drawn = (leathers: LinesTabModel['leathers']) => render(createElement(LinesTab, { order: (record.order as { value: Order }).value, model: { ...record, linesTab: { ...record.linesTab!, leathers } } }))
    expect(drawn({})).toContain('The product is still being read')
    expect(drawn(record.linesTab!.leathers)).not.toContain('The product is still being read')
    expect(drawn({ [STYLE_ID]: null })).not.toContain('The product is still being read')
  })

  it('Sales: no money anywhere and no word of it (en, it)', () => {
    for (const locale of LOCALES) {
      const text = textOf(drawTab('lines-sales', locale))
      expect(text).not.toMatch(/€|EUR/)
      expect(text).not.toMatch(/price|prezz/i)
    }
  })

  it('Read-only: no box, no new line, no bar', () => {
    const html = drawTab('lines-read-only')
    expect(html).not.toContain('<input')
    expect(textOf(html)).not.toMatch(/Add lines|Review and save/)
  })

  it('partly shipped: the plain numbers and the held words; two people: who saved, Keep mine / Take theirs in the cell', () => {
    const shipped = drawTab('lines-partly-shipped')
    expect(shipped).not.toContain('<input')
    expect(textOf(shipped)).toContain('Its lines are fixed once anything shipped')
    const moved = textOf(drawTab('lines-moved'))
    for (const words of ['Bea Esempio', 'Keep mine', 'Take theirs']) expect(moved, words).toContain(words)
  })

  // owr-s2-42 item 4 (pin moved; prototype rec.js:401 the tick's ONE small line, the same whether ticked or not): the tick on by default
  // when the total goes up; taken off, the box is unticked — no "Not ticked: …" line (the design's window draws none).
  it('Review and save: the tick on by default when the total goes up; taken off, unticked (en, it)', () => {
    const on = drawTab('lines-review')
    expect(on).toMatch(/<input(?=[^>]*type="checkbox")(?=[^>]*checked="")[^>]*>/)
    const off = drawTab('lines-review-tick-off')
    expect(off).not.toMatch(/<input(?=[^>]*type="checkbox")(?=[^>]*checked="")[^>]*>/)
    expect(textOf(off)).toContain('The customer gets a line in the chat and one button: Accept. The changes apply now in both cases.')
    expect(textOf(drawTab('lines-review-tick-off', 'it'))).not.toMatch(/\breview\.[a-zA-Z.]+/)
  })

  it('375: the changing tab with its bar (the grid draws each row as a card there)', () => {
    const html = drawTab('lines-phone')
    expect(textOf(html)).toContain('Review and save…')
    expect(designScreen.cases.find((item) => item.id === 'lines-phone')?.note).toContain('375')
  })
})
