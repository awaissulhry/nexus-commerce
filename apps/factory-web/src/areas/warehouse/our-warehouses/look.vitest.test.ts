import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { OurWarehousesView } from './view/OurWarehousesView'

/**
 * owr-s3-20 (look re-shoot 7, R7-2 = row W2-2; prototype office.js:53-58 `officeWarehouse`) — Shipping › Our warehouses: a warehouse
 * card's head and its empty state as the design draws them. Written, not run by the builder (the lead runs the checks). Made-up data
 * (fixtures.ts: Milan warehouse with three shipments, Lisbon warehouse with none).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(OurWarehousesView, { model: designScreen.cases.find((item) => item.id === id)!.model }), locale)

describe('owr-s3-20 R7-2 (office.js:56 `cardhead`): a warehouse card\'s head is the tile, the name and the number — always, 0 too', () => {
  const view = source('./view/OurWarehousesView.tsx')

  it('an empty warehouse says 0 and a warehouse with three shipments says 3: right after the name, in the kit\'s count chip, once each', () => {
    const drawn = html('normal')
    expect(drawn).toMatch(/>Lisbon warehouse<\/h2><span class="fw-sec-n">0<\/span>/)
    expect(drawn).toMatch(/>Milan warehouse<\/h2><span class="fw-sec-n">3<\/span>/)
    expect(drawn.match(/class="fw-sec-n"/g)).toHaveLength(2) // one per warehouse: never the kit's own number beside the tag
    expect(textOf(drawn)).toContain('Nothing here now.')
    expect(textOf(html('normal', 'it'))).toContain('Niente qui ora.')
  })

  it('the head holds nothing at its right: no ⓘ and no buttons\' side (the design draws neither)', () => {
    for (const id of ['normal', 'read-only']) {
      const drawn = html(id)
      expect(drawn, id).toContain('class="fw-pt-head is-marked"')
      expect(drawn, id).not.toContain('fw-pt-head-i')
      expect(drawn, id).not.toContain('nds-detailpop')
      expect(drawn, id).not.toContain('fw-pt-head-r')
    }
  })

  it('the view gives the section the tile, the tone and the number as the head\'s tag; it hands it no ⓘ and no count of the kit', () => {
    expect(view).toContain('<Section id={`warehouse-${section.siteId}`} title={section.name} icon={<Warehouse />} tone="slate" tags={<span className="fw-sec-n">{rows.length}</span>}>')
    expect(view).not.toContain('info=')
    expect(view).not.toContain('count={')
    expect(view).not.toContain('section.info')
    // the words of the ⓘ went with it, in both languages; the empty state's words stay
    for (const locale of LOCALES) {
      const keys = Object.keys(CATALOGUE[locale]['our-warehouses'] ?? {})
      expect(keys, locale).toContain('section.nothing')
      expect(keys.filter((key) => key.startsWith('section.')), locale).toEqual(['section.nothing'])
    }
  })
})

describe('owr-s3-20 W2-2 (base.css:191, v2.css:608 `.empty`): the empty warehouse — 36 px of room, 13 px words in the second text colour, a 26 px icon in the primary\'s soft circle', () => {
  const view = source('./view/OurWarehousesView.tsx')
  const css = source('../ready-to-ship/ready-to-ship.css')

  it('the block: 8 px between the circle and the words, 36 px over and under, the second text colour at the page\'s 13 px', () => {
    expect(css).toMatch(/\.fw-ows-empty \{\s*display: flex;\s*flex-direction: column;\s*align-items: center;\s*gap: var\(--nds-space-8\);\s*padding: 36px var\(--nds-space-12\);\s*color: var\(--nds-text-2\);\s*font-size: var\(--nds-font-size-base\);\s*text-align: center;\s*\}/)
  })

  it('the circle: 52 px (the 26 px icon + 13 px all round), the primary\'s soft ground, the icon in the primary', () => {
    expect(css).toMatch(/\.fw-ows-empty-ico \{[^}]*width: 52px;\s*height: 52px;\s*border-radius: 999px;\s*background: var\(--nds-primary-soft\);\s*color: var\(--nds-primary\);\s*\}/)
    expect(view).toContain('<span className="fw-ows-empty-ico">\n            <Warehouse size={26} aria-hidden />\n          </span>')
    expect(view).not.toContain('<Warehouse size={24} aria-hidden />')
  })

  it('tokens only in the sheet', () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})
