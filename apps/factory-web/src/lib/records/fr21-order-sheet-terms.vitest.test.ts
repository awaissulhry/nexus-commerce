import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LENS_RULES } from '@nexus/factory-domain/insights/flow'
import { ORDER_SHEET_FILTERS, ORDER_SHEET_STAGE_FACTS, ORDER_SHEET_STAGES } from '@nexus/factory-domain/views/filters/lists/sales'
import { BACKLOG_STATUSES } from '@nexus/factory-domain/insights/sales-reports/rules'
import { OPEN_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import { catalogueFor, createTranslator } from '../i18n/messages'
import { OFFICE_PAGES } from '../../shell/nav/office-nav'
import { PANELS } from '../../areas/home/today/panels'
import { listAddress, orderSheetTermsOf } from './record-links'

/**
 * FR-11 (fix round 2026-12-21, R2 #4–#5) — the doors that count orders by their facts open the Orders sheet on the sheet's own door terms:
 * Today's flow strip ("Waiting for deposit", "Partly shipped", "Shipped, to close"), Today's deposit panel ("See all") and Sales reports'
 * backlog. Each term is one the sheet's bar reads (ORDER_SHEET_FILTERS), needs the doors' own right (orders.view), is drawn only while a door
 * set it, and says its words in English and Italian. What each term keeps on the server: apps/factory-api
 * modules/sales/orders/fr21-sheet-doors.pg.vitest.test.ts. Written, not run (Owner rule: the end check runs it).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('FR-11 — the API list’s query → the sheet’s door term', () => {
  it('maps each counted stage to its term, exactly', () => {
    expect(orderSheetTermsOf({ status: 'CONFIRMED', deposit: 'OPEN' })).toEqual({ f: 'stage:deposit' })
    expect(orderSheetTermsOf({ deposit: 'OPEN' })).toEqual({ f: 'deposit:open' })
    expect(orderSheetTermsOf({ status: 'PARTLY_SHIPPED' })).toEqual({ f: 'stage:partly' })
    expect(orderSheetTermsOf({ status: 'SHIPPED' })).toEqual({ f: 'stage:shipped' })
    expect(orderSheetTermsOf({ open: 'true' })).toEqual({ f: 'stage:open' })
    // The order of the query's names does not matter.
    expect(orderSheetTermsOf({ deposit: 'OPEN', status: 'CONFIRMED' })).toEqual({ f: 'stage:deposit' })
  })

  it('keeps what was there: nothing → the sheet; late → Promised · Late; one state of a tab → the tab', () => {
    expect(orderSheetTermsOf({})).toEqual({})
    expect(orderSheetTermsOf({ late: 'true' })).toEqual({ f: 'promised:late' })
    expect(orderSheetTermsOf({ status: 'IN_PRODUCTION' })).toEqual({ life: 'production' })
  })

  it('still no page for a filter the sheet has nothing for, or one of these with anything more (never a near miss)', () => {
    const none: ReadonlyArray<Readonly<Record<string, string>>> = [
      { status: 'CLOSED' },
      { deposit: 'PAID' },
      { open: 'false' },
      { late: 'false' },
      { partyId: '0190a1b2-0000-7000-8000-00000000000a' },
      { status: 'IN_PRODUCTION', deposit: 'OPEN' },
      { status: 'SHIPPED', late: 'true' },
      { status: 'CONFIRMED', deposit: 'OPEN', late: 'true' },
      { open: 'true', partyId: '0190a1b2-0000-7000-8000-00000000000a' },
      { notAFilter: 'x' },
    ]
    for (const query of none) expect(orderSheetTermsOf(query), JSON.stringify(query)).toBeNull()
  })

  it('every door term is one the sheet’s bar reads, with no problem, and only for a holder of orders.view', () => {
    for (const f of ['stage:deposit', 'deposit:open', 'stage:partly', 'stage:shipped', 'stage:open']) {
      const withRight = readTerm(ORDER_SHEET_FILTERS, f, (permission) => permission === 'orders.view')
      expect(withRight.problems, f).toEqual([])
      expect(withRight.refused, f).toEqual([])
      // A designer (orders.view.own only) is refused the term in words (403), never given other rows.
      const without = readTerm(ORDER_SHEET_FILTERS, f, (permission) => permission === 'orders.view.own')
      expect(without.refused, f).toEqual([f.split(':')[0]])
    }
    expect(readTerm(ORDER_SHEET_FILTERS, 'stage:planned', () => true).problems).not.toEqual([])
  })

  it('the stages are the flow strip’s by the facts, and the backlog is the open orders', () => {
    expect([...ORDER_SHEET_STAGES]).toEqual(['deposit', 'partly', 'shipped', 'open'])
    const flow = new Map(LENS_RULES.ORDERS.stages.map((stage) => [stage.key, stage.filter]))
    expect(flow.get('WAITING_FOR_DEPOSIT')).toEqual({ status: 'CONFIRMED', deposit: 'OPEN' })
    expect(ORDER_SHEET_STAGE_FACTS.deposit).toEqual(['CONFIRMED'])
    expect(ORDER_SHEET_STAGE_FACTS.partly).toEqual([flow.get('PARTLY_SHIPPED')?.status])
    expect(ORDER_SHEET_STAGE_FACTS.shipped).toEqual([flow.get('SHIPPED')?.status])
    expect([...ORDER_SHEET_STAGE_FACTS.open].sort()).toEqual([...OPEN_STATUSES].sort())
    expect([...ORDER_SHEET_STAGE_FACTS.open].sort()).toEqual([...BACKLOG_STATUSES].sort())
  })

  it('the doors themselves: the flow strip’s stages and Today’s deposit panel open the sheet with their term', () => {
    const stage = (key: string) => listAddress(LENS_RULES.ORDERS.list, LENS_RULES.ORDERS.stages.find((entry) => entry.key === key)!.filter, OFFICE_PAGES)
    expect(stage('WAITING_FOR_DEPOSIT')).toBe('/sales/orders?f=stage%3Adeposit')
    expect(stage('PARTLY_SHIPPED')).toBe('/sales/orders?f=stage%3Apartly')
    expect(stage('SHIPPED')).toBe('/sales/orders?f=stage%3Ashipped')
    const deposits = PANELS.find((panel) => panel.id === 'ordersWaitingDeposit')!
    expect(listAddress(deposits.path, deposits.query, OFFICE_PAGES)).toBe('/sales/orders?f=deposit%3Aopen')
    // The panel's rows still come from the API's own list, by its own filter (any step: production never waits for the deposit).
    expect(deposits.query).toEqual({ deposit: 'OPEN' })
  })
})

describe('FR-11 — the sheet draws the door terms only while a door set them, in both languages', () => {
  const page = read('../../areas/sales/orders/list/office-sheet/OfficeSheetPage.tsx')

  it('the bar hides deposit and stage until a door names them, and says their values with its own words', () => {
    expect(page).toContain("hide: ['deposit', 'stage']")
    expect(page).toContain('deposit: (state) => t(`office.bar.deposit.${state}`)')
    expect(page).toContain('stage: (stage) => t(`office.bar.stage.${stage}`)')
  })

  it('every value has its words in English and Italian, and they differ', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, catalogueFor(locale, 'orders-sheet', 'office'))
      expect(t('office.bar.deposit.open')).not.toBe('office.bar.deposit.open')
      for (const stage of ORDER_SHEET_STAGES) expect(t(`office.bar.stage.${stage}`), `${locale} ${stage}`).not.toBe(`office.bar.stage.${stage}`)
      const field = createTranslator(locale, catalogueFor(locale, 'list-filters', 'office'))
      expect(field('field.deposit')).not.toBe('field.deposit')
      expect(field('field.stage')).not.toBe('field.stage')
    }
    const [english, italian] = (['en', 'it'] as const).map((locale) => createTranslator(locale, catalogueFor(locale, 'orders-sheet', 'office')))
    for (const stage of ORDER_SHEET_STAGES) expect(italian!(`office.bar.stage.${stage}`)).not.toBe(english!(`office.bar.stage.${stage}`))
  })
})
