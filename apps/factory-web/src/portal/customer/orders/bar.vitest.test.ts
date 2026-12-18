import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_ORDER_STATUSES, CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { DRAFT_ROW_WORDS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
import { PORTAL_REQUEST_STATES, REQUEST_STATE_WORDS } from '@nexus/factory-domain/sales/portal-requests/state'
import { ORDER_WAITS_FOR } from '@nexus/factory-domain/sales/orders/waits'
import { PORTAL_ORDER_ROW_KINDS, PORTAL_ORDERS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { groupQuery, termQuery } from './list-view-model'
import { NS } from './model'

/**
 * N33 — the filter bar of the customer's Orders & requests: ONE term over the Sheet and the List; the server keeps the rows by it (every
 * read of the page sends it: the sheet, "Show more", the pictures read again, the requests beside the orders and the file).
 */
const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8')

describe('N33 — the Orders bar', () => {
  it('every value it draws has words in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, CATALOGUE[locale][NS] ?? {})
      for (const side of ORDER_WAITS_FOR) expect(t(`bar.waits.${side}`), side).not.toContain('bar.')
      for (const key of ['bar.needsYou', 'kind.order', 'kind.orderRequest', 'kind.request']) expect(t(key), key).not.toBe(key)
      expect(t('bar.requestState', { state: 'X' })).toContain('X')
      expect(DRAFT_ROW_WORDS[locale]).toBeTruthy()
      for (const status of CUSTOMER_ORDER_STATUSES) expect(CUSTOMER_STATUS_WORDS[status][locale], status).toBeTruthy()
      for (const state of PORTAL_REQUEST_STATES) expect(REQUEST_STATE_WORDS[state][locale], state).toBeTruthy()
    }
    // The spec's values are the ones the page has words for (an order's status and a request's state never share a code).
    const status = PORTAL_ORDERS_FILTERS.fields.find((field) => field.key === 'status')
    expect(status && 'values' in status ? status.values : []).toEqual([...CUSTOMER_ORDER_STATUSES, ...PORTAL_REQUEST_STATES])
    expect(CUSTOMER_ORDER_STATUSES.filter((code) => (PORTAL_REQUEST_STATES as readonly string[]).includes(code))).toEqual([])
    expect(PORTAL_ORDER_ROW_KINDS).toEqual(['ORDER', 'REQUEST', 'DRAFT', 'INQUIRY'])
  })

  it('the address keeps the term with the group and the search; a new term keeps the rest', () => {
    expect(groupQuery(null, '', '')).toBe('')
    expect(groupQuery('REQUESTS', ' gloves ', 'kind:ORDER')).toBe('?chip=REQUESTS&q=gloves&f=kind%3AORDER')
    expect(termQuery('view=list&q=gloves', 'promised:late')).toBe('?view=list&q=gloves&f=promised%3Alate')
    expect(termQuery('view=list&f=kind%3AORDER', '')).toBe('?view=list')
    expect(termQuery('', '')).toBe('')
  })

  it('every read of the page sends the term, and the bar stands over both views', () => {
    expect(page).toMatch(/fetchSheet\(api, \{ chip: chipNow, q, f, \.\.\.\(ordersNow/)
    expect(page).toContain("fetchRequests(api, { state: 'ALL', limit: 200, f })")
    expect(page).toContain('fetchSheet(api, { chip: chipNow, q, f, offset: nextOffsetOf(rows) })')
    expect(page).toContain('fetchSheet(api, { chip: chipNow, q, f, ...(frame.me.permissions')
    expect(page).toContain('groupQuery(nextGroup, nextQ, f)')
    expect(page.match(/<ListFilterBar filter=\{bar\} \/>/g)).toHaveLength(2)
    expect(page.match(/empty=\{noRows\.instead \?\? undefined\}/g)).toHaveLength(2)
  })
})
