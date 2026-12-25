import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))
vi.mock('@/lib/workspaces/Link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))

const { ACTION_WIDTH, STOCK_WIDTH, actionWidthFor, actionWidthToSet, rateWidthToSet, stockDetailOf, stockWidthToSet } = await import('./queueColumns')
const { REST_HERE, holdKindOf, restIsHere, queueKeyHints, shipByHasBar, shipByPlainWords } = await import('./queueModel')

describe('Action column width per tab (boards O02 / O03, measured at 1440)', () => {
  it('is 150 on one-button tabs, 94 on On hold (Release alone, board O02b), 292 on Waiting, 206 on Snoozed and 352 on Snoozed with a short row', () => {
    expect(actionWidthFor('ready')).toBe(150)
    expect(actionWidthFor('waiting')).toBe(292)
    expect(actionWidthFor('held')).toBe(94)
    expect(actionWidthFor('snoozed')).toBe(206)
    expect(actionWidthFor('snoozed', true)).toBe(352)
    expect(actionWidthFor('ready', true)).toBe(150)
  })
  it('moves a default width (or an earlier default) to the tab default', () => {
    expect(actionWidthToSet('snoozed', ACTION_WIDTH.one)).toBe(206)
    expect(actionWidthToSet('snoozed', 340)).toBe(206)
    expect(actionWidthToSet('snoozed', 206, true)).toBe(352)
    expect(actionWidthToSet('snoozed', 352, false)).toBe(206)
    expect(actionWidthToSet('ready', ACTION_WIDTH.snoozed)).toBe(150)
    expect(actionWidthToSet('waiting', ACTION_WIDTH.one)).toBe(292)
    expect(actionWidthToSet('waiting', 280)).toBe(292)
    expect(actionWidthToSet('ready', ACTION_WIDTH.waiting)).toBe(150)
  })
  it('leaves the width alone when it already fits the tab', () => {
    expect(actionWidthToSet('ready', 150)).toBeNull()
    expect(actionWidthToSet('snoozed', 206)).toBeNull()
    expect(actionWidthToSet('waiting', 292)).toBeNull()
  })
  it('keeps a width a person or a saved view set', () => {
    expect(actionWidthToSet('snoozed', 180)).toBeNull()
    expect(actionWidthToSet('ready', 240)).toBeNull()
  })
})

describe('Carrier · rate width per tab (board O02b: 195 on On hold, else 100 for one dimmed "—")', () => {
  it('widens on On hold and narrows back; keeps a width a person set', () => {
    expect(rateWidthToSet('held', 100)).toBe(195)
    expect(rateWidthToSet('ready', 195)).toBe(100)
    expect(rateWidthToSet('ready', 148)).toBe(100)
    expect(rateWidthToSet('held', 195)).toBeNull()
    expect(rateWidthToSet('held', 230)).toBeNull()
    expect(actionWidthToSet('held', ACTION_WIDTH.one)).toBe(94)
    expect(actionWidthToSet('ready', ACTION_WIDTH.held)).toBe(150)
  })
})

describe('Stock width per tab (visual pass: a check 64, Waiting cells 260, On hold with its reason 200, Snoozed 184)', () => {
  it('follows the tab from any default and keeps a width a person set', () => {
    expect(stockWidthToSet('waiting', STOCK_WIDTH.ready)).toBe(260)
    expect(stockWidthToSet('waiting', 220)).toBe(260)
    expect(stockWidthToSet('ready', STOCK_WIDTH.waiting)).toBe(64)
    expect(stockWidthToSet('held', 184)).toBe(200)
    expect(stockWidthToSet('held', 120)).toBe(200)
    expect(stockWidthToSet('snoozed', 184)).toBeNull()
    expect(stockWidthToSet('ready', 300)).toBeNull()
  })
})

describe('visual pass cell words (P1 §3.1)', () => {
  it('names the hold kind on its Pill', () => {
    expect(holdKindOf('Auto-held by rule "Orders over €500"')).toBe('Rule')
    expect(holdKindOf('Address could not be checked')).toBe('Address')
    // The rest of a part shipment, and its stock came (06-21).
    const rest = { hold: { reason: 'Waiting for stock' }, stockState: 'READY', shortLines: [], shortUnits: 0 } as never
    expect([restIsHere(rest), stockDetailOf(rest)]).toEqual([true, REST_HERE.line])
    expect(restIsHere({ hold: { reason: 'Waiting for stock' }, stockState: 'SHORT' } as never)).toBe(false)
    expect(holdKindOf('Waiting for stock')).toBe('Stock')
    expect(holdKindOf('Customer asked to wait')).toBe('Manual')
    expect(holdKindOf(null)).toBe('Manual')
  })
  it('draws the DueCell bar only for overdue and due-today orders; later ones read plain', () => {
    expect(shipByHasBar('OVERDUE')).toBe(true)
    expect(shipByHasBar('TODAY')).toBe(true)
    expect(shipByHasBar('TOMORROW')).toBe(false)
    const now = Date.UTC(2026, 11, 10, 9, 0)
    expect(shipByPlainWords('2026-12-11T17:00:00Z', now, 'UTC')).toBe('Tomorrow 17:00')
    expect(shipByPlainWords('2026-12-12T09:00:00Z', now, 'UTC')).toBe('Sat 12 Dec')
    expect(shipByPlainWords(null, now, 'UTC')).toBe('No ship-by date')
  })
})

describe('the sheet ? keys (lead RULING R3)', () => {
  it('writes the tab keys once as "1–5 Tabs", letters lower-case, drops held keys, ends with Shift+click', () => {
    const hints = queueKeyHints([
      // As the DS hook (shortcutKeyLabel) prints them: letters upper-case, Escape as "Esc".
      { keyLabel: '/', label: 'Search' }, { keyLabel: 'J', label: 'Next row' }, { keyLabel: 'C', label: 'Create shipments', disabled: 'Not on this tab' },
      { keyLabel: '1', label: 'Ready to ship' }, { keyLabel: '2', label: 'Waiting for stock' }, { keyLabel: '3', label: 'On hold' }, { keyLabel: '4', label: 'Snoozed' },
      { keyLabel: 'Esc', label: 'Clear the ticks' },
    ])
    expect(hints.map((h) => `${h.keyLabel} ${h.label}`)).toEqual(['/ Search', 'j Next row', '1–5 Tabs', 'Esc Clear the ticks', 'Shift+click ticks a range'])
  })
})
