/** SupplyStoryTimeline (FBA v3 boards X02–X04): day groups, today's tint, page tags, ahead hollow, New. Server markup. */
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { expect, it } from 'vitest'

import { SupplyStoryTimeline, type SupplyStoryGroup } from './SupplyStoryTimeline'

const groups: SupplyStoryGroup[] = [
  { key: 'ahead', heading: 'Ahead · forecast and dates, not yet happened', steps: [
    { key: 'a1', label: 'PO-2662 part A lands', tone: 'info', at: null, when: 'Fri 18 Dec', page: 'Inbound', detail: 'Supplier ETA (confirmed)' },
  ] },
  { key: 'today', heading: 'Today · Mon 14 Dec', today: true, steps: [
    { key: 'e1', label: 'Alert sent: Out · Both', tone: 'neutral', at: '2026-12-14T16:05:00Z', when: '16:05', page: 'Alerts', isNew: true },
    { key: 'e2', label: 'Own stock out', tone: 'danger', at: '2026-12-14T09:02:00Z', when: '09:02', page: 'Stock', action: h('a', { href: '/x' }, 'Open') },
  ] },
  { key: 'none', heading: 'Sat 12 Dec', steps: [] },
]

const html = render(h(SupplyStoryTimeline, { label: 'Supply story GALE-JKT-BLK-M', groups }))

it('one named section, one list a day group named by its heading; an empty group is not drawn', () => {
  expect(html).toMatch(/^<section class="nds-supply-tl" aria-label="Supply story GALE-JKT-BLK-M">/)
  expect(html.match(/<ol class="nds-timeline nds-supply-tl-list"/g)).toHaveLength(2)
  expect(html).toContain('aria-label="Today · Mon 14 Dec"')
  expect(html).not.toContain('Sat 12 Dec')
})

it('today on its tint; headings hidden from a screen reader (each step says its own time)', () => {
  expect(html).toContain('<p class="nds-supply-tl-day is-today" aria-hidden="true"><span>Today · Mon 14 Dec</span></p>')
})

it('ahead is hollow with its date words; each step has its page tag; New after a live event; the danger word', () => {
  expect(html).toMatch(/is-pending[^]*Fri 18 Dec<\/span><span class="nds-supply-tl-pg">Inbound<\/span>/)
  expect(html).toContain('Alert sent: Out · Both<span class="nds-supply-tl-new">New</span>')
  expect(html).toContain('<span class="nds-vh">Problem: </span>Own stock out')
  expect(html).toContain('has-action')
})
