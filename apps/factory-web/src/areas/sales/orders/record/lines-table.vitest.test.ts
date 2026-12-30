import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AMEND_PREVIEW, AMEND_PREVIEW_PROBLEMS, LINE_BLK, order } from '../_demo/fixtures'
import type { Order } from '../api'
import type { Freeze } from '../depth/api'
import { cellLockOf, chargesOf, designTotalsOf, priceLockOf, serverFiguresOf } from './lines-table'

/**
 * F-OL-01 (d), F-OL-09 (Order LINES lane): what the Lines tab says round its grid — a company lock on a size and on the price, the
 * charges, and the totals: the order's saved figures, or the server's of what is typed, never an estimate. Made-up names and numbers.
 */

const production = order('IN_PRODUCTION')
const confirmed = order('CONFIRMED')
const withFee: Order = { ...production, lines: [...production.lines, { ...production.lines[0]!, id: 'fee', seq: 90, kind: 'FEE', feeKind: 'DEVELOPMENT', netAmount: 48000, sizes: [], quantity: 1 }] }

describe('F-OL-01 (d): the company lock and the charges', () => {
  it('a lock on a size and on the price; an open size, and no rules read: none', () => {
    const freeze = { lines: [{ lineId: LINE_BLK, seq: 10, stage: 'CUT', on: null, fields: [{ field: 'PRICE', state: 'CHANGE_REQUEST', frozenFrom: 'CUT' }], sizes: [{ size: '50', stage: 'CUT', on: null, locked: true, state: 'CHANGE_REQUEST' }, { size: '52', stage: 'FINISHED', on: null, locked: true, state: 'BLOCKED' }, { size: '54', stage: null, on: null, locked: false, state: 'OPEN' }] }] } as unknown as Freeze
    expect(cellLockOf(freeze, LINE_BLK, '50')).toEqual({ state: 'CHANGE_REQUEST', stage: 'CUT' })
    expect(cellLockOf(freeze, LINE_BLK, '52')).toEqual({ state: 'BLOCKED', stage: 'FINISHED' })
    expect(cellLockOf(freeze, LINE_BLK, '54')).toBeNull()
    expect(cellLockOf(null, LINE_BLK, '50')).toBeNull()
    expect(priceLockOf(freeze, LINE_BLK)).toEqual({ state: 'CHANGE_REQUEST', stage: 'CUT' })
    expect(priceLockOf(null, LINE_BLK)).toBeNull()
  })

  it('each charge with its kind, the style it is for and its amount; no charge: none', () => {
    expect(chargesOf(production)).toEqual([])
    expect(chargesOf(withFee)).toEqual([{ id: 'fee', kind: 'DEVELOPMENT', forStyle: 'DEMO-JKT-01', amount: 48000, label: null }]) // owr-s2-9w G3: + label (a CHARGE's own words; null for the quote's kinds)
  })
})

describe('F-OL-09: the totals — saved, or the server\'s of what is typed', () => {
  it('the order\'s own: the lines without the charges, the charges, the total before VAT', () => {
    expect(designTotalsOf(production)).toEqual({ lines: 624000, charges: 0, total: 624000, paid: null })
    expect(designTotalsOf(withFee)).toEqual({ lines: 576000, charges: 48000, total: 624000, paid: null })
  })

  it('a consumer\'s order the same, and what they pay with the VAT', () => {
    expect(designTotalsOf({ ...withFee, priceBasis: 'GROSS' })).toEqual({ lines: 576000, charges: 48000, total: 624000, paid: production.grossAmount })
  })

  it('with the preview\'s figures: the server\'s net, or its gross', () => {
    const figures = serverFiguresOf(AMEND_PREVIEW)!
    expect(figures).toEqual({ net: 894000, gross: 1090680 })
    expect(designTotalsOf(confirmed, figures)).toEqual({ lines: 894000, charges: 0, total: 894000, paid: null })
    expect(designTotalsOf({ ...confirmed, priceBasis: 'GROSS' }, figures)).toMatchObject({ total: 894000, paid: 1090680 })
  })

  it('no figures of a refused change, nor of a preview with no prices (Sales: the API sends no money)', () => {
    expect(serverFiguresOf(AMEND_PREVIEW_PROBLEMS)).toBeNull()
    expect(serverFiguresOf({ ...AMEND_PREVIEW, diff: { ...AMEND_PREVIEW.diff!, prices: undefined } })).toBeNull()
    expect(serverFiguresOf(null)).toBeNull()
  })

  it('an order read without prices has no figure at all', () => {
    const blind = { ...production, netAmount: undefined, grossAmount: undefined, lines: production.lines.map((line) => ({ ...line, netAmount: undefined, unitPrice: undefined })) }
    expect(designTotalsOf(blind)).toEqual({ lines: null, charges: 0, total: null, paid: null })
  })

  it('the container asks them for a price reader only, a moment after the last change, never while the Review is open', () => {
    const hook = readFileSync(new URL('./lines/use-office-lines.ts', import.meta.url), 'utf8')
    expect(hook).toContain('if (!can.price || !order || !key || reviewOpen || seenKey === key) return')
    expect(hook).toContain('const figures = can.price && order && key && seen?.key === key ? serverFiguresOf(seen.preview) : null')
  })
})
