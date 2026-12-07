import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../lib/i18n/messages'
import { abilitiesOf } from './_shared/model'
import { paymentsReads } from './payments/list/list-model'
import { settingsReads } from './settings/settings-model'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep re-check): a Planner who opened Finance › Payments or Finance › Settings by its
 * address saw the page's honest refusal, but the page still sent its read first (GET /payments, GET /invoicing/settings), answered 403.
 * Now each decides from the person's rights before reading: without the right, the same refusal at once and no read. The web tests run
 * in node (no DOM): the rules are run for real, the containers' gates are pinned as source. Made-up rights.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const API = '../../../../factory-api/src/modules/'

describe('gh-b-12 — Payments asks nothing of a person who may not see payments', () => {
  it('reads with payments.view, holds without it', () => {
    expect(paymentsReads(abilitiesOf(['payments.view']))).toBe('read')
    expect(paymentsReads(abilitiesOf(['invoices.view', 'orders.view', 'payments.record']))).toBe('held')
    expect(paymentsReads(abilitiesOf([]))).toBe('held')
  })

  it('the right is the one the API manifest names for the read', () => {
    expect(src(`${API}payments/manifest.ts`)).toContain("'GET /payments': { audiences: ['office'], permission: 'payments.view', scope: 'record' }")
    expect(src('./_shared/model.ts')).toContain("viewPayments: held.has('payments.view'),")
  })

  it('the tiles and the list hold before they read, with the words a 403 gave', () => {
    const page = src('./payments/list/PaymentsPage.tsx')
    expect(page).toContain('const reads = paymentsReads(can)')
    const tiles = "if (reads === 'held') return setTiles(null)"
    expect(page.indexOf(tiles)).toBeGreaterThan(-1)
    expect(page.indexOf(tiles)).toBeLessThan(page.indexOf("listPayments(api, { status: 'RECEIVED', limit: TILE_LIMIT })"))
    const list = "if (reads === 'held') return setList({ items: null, more: false, problem: 'problem.read.forbidden' })"
    expect(page.indexOf(list)).toBeGreaterThan(-1)
    expect(page.indexOf(list)).toBeLessThan(page.indexOf('const page = await listPayments(api, queryOf(rows))'))
    expect(CATALOGUE.en.finance!['problem.read.forbidden']).toBe('Your role does not show this.')
    expect(CATALOGUE.it.finance!['problem.read.forbidden']).toBeTruthy()
  })
})

describe('gh-b-12 — Finance settings asks nothing of a person who may not see invoices', () => {
  it('reads with invoices.view, holds without it', () => {
    expect(settingsReads(abilitiesOf(['invoices.view']))).toBe('read')
    expect(settingsReads(abilitiesOf(['payments.view', 'companies.bank.view']))).toBe('held')
    expect(settingsReads(abilitiesOf([]))).toBe('held')
  })

  it('the right is the one the API manifest names for the read', () => {
    expect(src(`${API}invoicing/manifest.ts`)).toContain("'GET /invoicing/settings': { audiences: ['office'], permission: 'invoices.view', scope: 'record' }")
  })

  it('the page holds before it reads: the "forbidden" state a 403 gave', () => {
    const page = src('./settings/FinanceSettingsPage.tsx')
    expect(page).toContain('const reads = settingsReads(can)')
    const gate = "if (reads === 'held') return setSettings({ status: 'forbidden' })"
    expect(page.indexOf(gate)).toBeGreaterThan(-1)
    expect(page.indexOf(gate)).toBeLessThan(page.indexOf('const answer = await getFinanceSettings(api)'))
    expect(page).toContain("if (isApiError(error) && error.kind === 'forbidden') setSettings({ status: 'forbidden' })")
    expect(CATALOGUE.en.finance!['settings.state.forbidden.title']).toBeTruthy()
    expect(CATALOGUE.it.finance!['settings.state.forbidden.title']).toBeTruthy()
  })
})
