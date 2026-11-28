import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { Factory, Mail } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { OfficeCard, OfficeEmpty, OfficeFlag, OfficeTiles, RowCard } from './view/OfficeCards'

/**
 * owb-of-lm1 (LOOK MATCH, prototype v2.css .kpi · .card/.cardhead · .bcard · .flag · .empty) — the office pages' shared parts: ONE look on
 * Orders, Today, Incoming and the Design desk. A tone is a DS group tone through the department tone class; nothing is a raw colour.
 */
describe('owb-of-lm1 — the office cards', () => {
  it('a tile: icon tile, number, words; a filter is a pressed button, a door a link, no number a dash', () => {
    const drawn = renderToString(
      createElement(OfficeTiles, {
        label: 'Tiles',
        tiles: [
          { key: 'a', count: 3, label: 'Incoming', icon: Mail, tone: 'blue', onClick: () => undefined, pressed: true },
          { key: 'b', count: 1, label: 'In production', icon: Factory, tone: 'orange', href: '/w/demo/sales/orders?life=production' },
          { key: 'c', count: null, label: 'Place the scan code', icon: Factory, tone: 'violet' },
        ],
      }),
    )
    expect(drawn).toContain('aria-pressed="true"')
    expect(drawn).toContain('fw-dept-tone-blue')
    expect(drawn).toContain('href="/w/demo/sales/orders?life=production"')
    expect(drawn).toContain('>—<')
    expect(drawn).toContain('role="group"')
  })
  it('a card head: icon tile · title · count · its line · its end; the empty line; a row card with its title as the door', () => {
    const drawn = renderToString(
      createElement(OfficeCard, { icon: Mail, tone: 'blue', title: 'Incoming', count: 2, sub: 'Every order that a customer sent, in one list.', end: 'END' }, [
        createElement(OfficeEmpty, { key: 'e', children: 'Nothing waits for you.' }),
        createElement(RowCard, { key: 'r', tone: 'blue', title: 'SO-1 · Jackets', href: '/w/demo/sales/orders/o1', sub: 'Seed Racing', chip: createElement(OfficeFlag, { tone: 'pink', children: 'The designer helps' }) }),
      ]),
    )
    for (const words of ['<h2', 'Incoming', '>2<', 'Every order that a customer sent', 'END', 'Nothing waits for you.', 'href="/w/demo/sales/orders/o1"', 'The designer helps', 'fw-dept-tone-pink']) expect(drawn).toContain(words)
  })
  it('DS tokens only in the part’s CSS (no raw colour)', () => {
    const css = readFileSync(new URL('./view/office-cards.css', import.meta.url), 'utf8')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i)
  })
})
