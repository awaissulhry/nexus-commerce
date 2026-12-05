import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { healthView } from '../../../../lib/production/model'
import { ORDER_FLOW_NS } from './flow-words'
import { piecePlacesOf } from './production/flow-now'

/**
 * owr-a-f8d (lead 43's yes after the last walk, look/BUILD-A.md rows 8 + 9; the "Late" item of BUILD-C's walk) — an order says "Late" as P
 * (ui.js:49 lateFlag: no days for a late order: the band, Production now, the orders list, the Overview's line pill; the band's why keeps
 * the days); two baskets of one line say "Jacket 1 · piece 1 of 2" (rec.js:43); the phone Baskets card as P's stacked table
 * (q-order.css:38-51); Problems & holds' short door "Open to the department" (rec.js:461). Made-up data.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const word = (locale: 'en' | 'it', key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]

describe('owr-a-f8d: "Late" as P — no days for a late order', () => {
  it('the shared chip has a short form: "Late", while the long form still says "Late · N d" (work orders keep it)', () => {
    const input = { computed: 'LATE' as const, daysLate: 4 }
    const long = healthView('office', input)
    const short = healthView('office', input, true)
    expect(long !== 'unknown' && long.words).toEqual({ key: 'parts.health.lateBy', params: { count: 4 } })
    expect(short !== 'unknown' && short.words).toEqual({ key: 'parts.health.LATE' })
    // The short form changes only Late: At risk stays as it is.
    const risk = healthView('office', { computed: 'AT_RISK', daysLate: null }, true)
    expect(risk !== 'unknown' && risk.words).toEqual({ key: 'parts.health.AT_RISK' })
  })

  it('the band draws the short chip (its why keeps the days); Production now, its fallback and the orders list give no days', () => {
    const band = read('areas/sales/orders/record/view/OverviewTab.tsx')
    expect(band).toContain('return <HealthPill face="office" {...input} short />')
    expect(read('lib/production/view/HealthPill.tsx')).toContain("{view.state === 'LATE' && input.daysLate ? ` — ${w.t('parts.health.lateDays', { count: input.daysLate })}` : ''}")
    expect(read('areas/sales/orders/record/view/production/NowSection.tsx')).toContain('{...healthInputOf(order, headline, read?.dates ?? null)} daysLate={null} explain={false} />')
    expect(read('areas/sales/orders/record/view/production/FlowNow.tsx')).toContain('daysLate={null} explain={false} />')
    const sheet = read('areas/sales/orders/list/sheet/parts.tsx')
    expect(sheet).toContain('{health && <HealthPill face="office" explain={false} computed={health} />}')
    expect(sheet).not.toContain('daysLate={row.daysLate}')
    // The Overview's line pill: plain "Late" (no days kept anywhere in its rule).
    expect(read('areas/sales/orders/record/view/overview/ProgressCard.tsx')).toContain("return w.t('parts.health.LATE')")
    expect(read('areas/sales/orders/record/overview/progress.ts')).toContain("pills.push({ kind: 'late' })")
  })
})

describe('owr-a-f8d: two baskets of one line say their place (P rec.js:43)', () => {
  const card = (bundleId: string, code: string, salesOrderLineId: string | null) => ({ bundleId, code, salesOrderLineId })

  it('k by the basket code, n = the baskets of that line; a basket alone on its line, or with no line, has no place', () => {
    const places = piecePlacesOf([card('b2', '0000D0', 'line-1'), card('b1', '0000CZ', 'line-1'), card('b3', '0000CS', 'line-2'), card('b4', '0000CT', null)])
    expect(places.get('b1')).toEqual({ k: 1, n: 2 })
    expect(places.get('b2')).toEqual({ k: 2, n: 2 })
    expect(places.has('b3')).toBe(false)
    expect(places.has('b4')).toBe(false)
  })

  it('the words in English and Italian; the Baskets row uses them only with a line name', () => {
    expect([word('en', 'owr.baskets.pieceOfN'), word('it', 'owr.baskets.pieceOfN')]).toEqual(['{name} · piece {k} of {n}', '{name} · pezzo {k} di {n}'])
    const section = read('areas/sales/orders/record/view/production/WorkOrdersSection.tsx')
    expect(section).toContain("return name && place ? f('owr.baskets.pieceOfN', { name, k: place.k, n: place.n }) : name")
  })
})

describe('owr-a-f8d: the phone Baskets card and the short restrict door, as P', () => {
  it('the card: code + "Move or give…" in its head row, each label 104 px on the left of its value (P q-order.css:43-49)', () => {
    const css = read('areas/sales/orders/record/view/production/flow-production.css')
    const phone = css.slice(css.indexOf('@container pt (max-width: 719px)'))
    expect(phone).toContain('grid-template-columns: auto minmax(0, 1fr) auto;')
    expect(phone).toContain('.fw-flow-btable td.fw-flow-btable-code { grid-column: 1 / 3; grid-row: 1; }')
    expect(phone).toContain('.fw-flow-btable td.fw-flow-btable-open { grid-column: 3; grid-row: 1; justify-self: end; text-align: end; }')
    expect(phone).toContain('flex: 0 0 104px;')
    expect(phone).not.toContain('display: block; font-size: var(--nds-font-size-xs)') // the old label above its value
  })

  it('Problems & holds says "Restrict" / "Open to the department"; the Overview keeps "Restrict on the floor" / "Open it to the department"', () => {
    expect([word('en', 'owr.liftShort'), word('it', 'owr.liftShort')]).toEqual(['Open to the department', 'Apri al reparto'])
    expect(word('en', 'floor.lift')).toBe('Open it to the department')
    expect(read('areas/sales/orders/record/view/overview/FlowParts.tsx')).toContain("{restricted ? (short ? f('owr.liftShort') : f('floor.lift')) : short ? f('owr.restrictShort') : f('floor.restrict')}")
  })
})
