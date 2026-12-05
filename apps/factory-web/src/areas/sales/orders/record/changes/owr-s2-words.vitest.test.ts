import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { canChangeOf } from '../../../../../portal/customer/orders/view/AsksChangesWindow'
import { abilitiesOf } from '../../model'
import { FREEZE_NONE } from '../../depth/demo/fixtures'
import { changeAnywayOf, freezeVerdictOf, isFinalVerdict, linesDoorOf, type DesignRow } from './freeze'

/**
 * owr-s2-words (no-stops research § 2, plan-S2 PR 2) — two honest-word fixes on "Can it still change?":
 *   (a) a PARTLY_SHIPPED order said "Goods have left: the lines no longer change. A later change is a return." and hid the Lines door —
 *       untrue for the pieces not shipped: the server amends no line then (AMEND_STATUSES), but Close short is allowed
 *       (CLOSE_SHORT_STATUSES), and the changed pieces are ordered again (Copy as new quote…). The portal said "It left the factory".
 *   (b) "Can't change any more" read as a stop for a holder of orders.freeze.override, whom Lines' Save lets pass with a reason (B45).
 */

const none = { waitingForYes: null, changes: [] } as never
const row = (key: DesignRow['key'], now: DesignRow['now'], also: DesignRow['also'] = null): DesignRow => ({ key, now, also, next: { word: now, stage: null, onPieces: false } })

describe('(a) a partly shipped order: what left, and the path for the rest', () => {
  it('its own verdict, not final: the door to Lines stays (Close short) for orders.manage', () => {
    const verdict = freezeVerdictOf({ status: 'PARTLY_SHIPPED', changes: none, freeze: { value: FREEZE_NONE, problem: null } })
    expect(verdict).toEqual({ kind: 'partlyShipped' })
    expect(isFinalVerdict(verdict)).toBe(false)
    expect(linesDoorOf(verdict, { manage: true })).toEqual({ held: null })
    expect(linesDoorOf(verdict, { manage: false })).toBeNull()
    // shipped and delivered orders keep "Goods have left"
    expect(freezeVerdictOf({ status: 'SHIPPED', changes: none, freeze: null }).kind).toBe('goodsLeft')
  })

  it('the words say the true path, in en and it', () => {
    expect(CATALOGUE.en.orders?.['changesTab.freeze.verdict.partlyShipped']).toBe('Part of it has left: what left no longer changes (a return). For the rest: close it short on the Lines tab and order it again (Copy as new quote…).')
    for (const locale of LOCALES) expect(CATALOGUE[locale].orders?.['changesTab.freeze.verdict.partlyShipped'], locale).toBeTruthy()
  })

  it('the section draws it with the shipped line and the Lines door', () => {
    const view = readFileSync(new URL('./view/FreezeSection.tsx', import.meta.url), 'utf8')
    expect(view).toContain("if (isFinalVerdict(verdict) || verdict.kind === 'partlyShipped') {")
    expect(view).toContain("const shipped = verdict.kind === 'goodsLeft' || verdict.kind === 'partlyShipped'")
    expect(view).toContain('<Section id="freeze" {...sectionMarkOf(model.flow, \'freeze\')} title={title} answer={answer} info={info} buttons={buttons}>')
  })

  it('the portal: "Partly" — what left is a return, the rest goes to the chat (no change ask while partly shipped)', () => {
    expect(canChangeOf('left', true, true).sentence).toBe('changes.can.sentence.partly')
    expect(canChangeOf('left', true).sentence).toBe('changes.can.sentence.left')
    expect(CATALOGUE.en['portal-order-page']?.['changes.can.sentence.partly']).toBe('**Partly.** What left the factory is a return; for the rest, write to the factory in the chat.')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['portal-order-page']?.['changes.can.sentence.partly'], locale).toBeTruthy()
    const window = readFileSync(new URL('../../../../../portal/customer/orders/view/AsksChangesWindow.tsx', import.meta.url), 'utf8')
    expect(window).toContain("canChangeOf(model.stage ?? changeStageOf(order.status), model.record.seesPrices, order.status === 'PARTLY_SHIPPED')")
  })
})

describe('(b) "Can\'t change any more" for who may still change it', () => {
  it('the right comes from orders.freeze.override', () => {
    expect(abilitiesOf(['orders.view', 'orders.manage', 'orders.freeze.override']).freezeOverride).toBe(true)
    expect(abilitiesOf(['orders.view', 'orders.manage']).freezeOverride).toBe(false)
  })

  it('only on the Lines row (the freeze rules are passed at Lines\' Save), when it or its stricter part can\'t change', () => {
    const may = { freezeOverride: true }
    expect(changeAnywayOf(row('lines', 'cantChange'), may)).toBe(true)
    expect(changeAnywayOf(row('lines', 'needsYes', { field: 'COLOURWAY', word: 'cantChange' }), may)).toBe(true)
    expect(changeAnywayOf(row('lines', 'needsYes'), may)).toBe(false)
    expect(changeAnywayOf(row('lines', 'cantChange'), { freezeOverride: false })).toBe(false)
    expect(changeAnywayOf(row('lines', 'cantChange'), {})).toBe(false)
    // the design's "fixed" is P's own words (no rule, no Save that passes it); the other rows have no such Save
    for (const key of ['design', 'promise', 'price', 'delivery'] as const) expect(changeAnywayOf(row(key, 'cantChange'), may), key).toBe(false)
  })

  it('the quiet words, and the section draws them under the Now chip', () => {
    expect(CATALOGUE.en.orders?.['changesTab.freeze.p.anyway']).toBe('You may still change it: Save asks you why.')
    for (const locale of LOCALES) expect(CATALOGUE[locale].orders?.['changesTab.freeze.p.anyway'], locale).toBeTruthy()
    const view = readFileSync(new URL('./view/FreezeSection.tsx', import.meta.url), 'utf8')
    expect(view).toContain("{changeAnywayOf(row, model.can) && <span className=\"fw-pt-sub\">{t('changesTab.freeze.p.anyway')}</span>}")
  })
})
