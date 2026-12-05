import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'

/**
 * owr-s1-s7-1 (no-stops S7, B1; design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/plan-S1.md): after a cancel, the floor
 * finds a CANCELLED work order by its scanned number while it still holds stock (the API: inventory/issue/picking.ts). Its pick
 * list is not open, so the scan stays held; the card's line says the truth: nothing is issued to it, and what it still holds goes
 * back with Return unused (the screen's own button). Any other closed state keeps "Ask the office".
 */

const view = readFileSync(new URL('./view/PickView.tsx', import.meta.url), 'utf8')

describe('owr-s1-s7-1: a cancelled work order on the pick screen gives back what it holds', () => {
  it('names Return unused, with the button\'s own words, in every language', () => {
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['floor-issue'] ?? {}
      const line = words['list.cancelledReturn']
      expect(line, locale).toBeTruthy()
      expect(line, locale).toContain(words['return.open'])
      // The floor needs no office for it: no "Ask the office" here.
      expect(line, locale).not.toMatch(/office|ufficio/i)
    }
  })

  it('shows that line for a CANCELLED work order only; the scan stays held for any work order that is not open', () => {
    expect(view).toContain("list.workOrder.status === 'CANCELLED' ? t('list.cancelledReturn') : t('list.notOpen', { status: statusOf(list.workOrder.status) })")
    expect(view).toContain('const scanHeld = (!model.online && !walk) || !list.workOrder.issuable || Boolean(model.held)')
  })
})
