import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))
vi.mock('@/lib/workspaces/Link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))

const { ACTION_WIDTH, actionWidthFor, actionWidthToSet, rateWidthToSet, stockSubParts } = await import('./queueColumns')
const { queueKeyHints } = await import('./queueModel')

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

describe('Carrier · rate width per tab (board O02b: 195 on On hold, else 148)', () => {
  it('widens on On hold and narrows back; keeps a width a person set', () => {
    expect(rateWidthToSet('held', 148)).toBe(195)
    expect(rateWidthToSet('ready', 195)).toBe(148)
    expect(rateWidthToSet('held', 195)).toBeNull()
    expect(rateWidthToSet('held', 230)).toBeNull()
    expect(actionWidthToSet('held', ACTION_WIDTH.one)).toBe(94)
    expect(actionWidthToSet('ready', ACTION_WIDTH.held)).toBe(150)
  })
})

describe('Stock sub-line keeps its meaning whole (board O03 "need 2, have 0")', () => {
  const short = (lines: Array<{ sku: string; need: number; have: number; reason: 'SHORT' | 'UNLINKED' }>) =>
    ({ stockState: 'SHORT' as const, shortLines: lines.map((l) => ({ ...l, productId: null })), snoozedUntil: null })
  it('splits the SKU (it cuts first) from the need/have words (never cut)', () => {
    expect(stockSubParts(short([{ sku: 'MOSS-BOOT-BRN-43', need: 2, have: 0, reason: 'SHORT' }]))).toEqual({ head: 'MOSS-BOOT-BRN-43:', tail: '\u00a0need 2, have 0' })
    expect(stockSubParts(short([{ sku: 'MOSS-KEY-OLV', need: 1, have: 0, reason: 'UNLINKED' }]))?.tail).toBe('\u00a0no product linked')
    expect(stockSubParts(short([{ sku: 'A', need: 1, have: 0, reason: 'SHORT' }, { sku: 'B', need: 3, have: 1, reason: 'SHORT' }]))?.tail).toBe('\u00a0need 1, have 0 · 1 more')
  })
  it('one run of words (Ready, held, snoozed) is not split: it cuts with "…" and its title', () => {
    expect(stockSubParts({ stockState: 'READY', shortLines: [], snoozedUntil: null })).toBeNull()
    expect(stockSubParts({ ...short([{ sku: 'A', need: 1, have: 0, reason: 'SHORT' }]), hold: { shipmentId: 's', heldAt: null, reason: 'x' } } as never)).toBeNull()
  })
})

describe('the sheet ? keys (lead RULING R3)', () => {
  it('writes the tab keys once as "1–4 Tabs", letters lower-case, drops held keys, ends with Shift+click', () => {
    const hints = queueKeyHints([
      // As the DS hook (shortcutKeyLabel) prints them: letters upper-case, Escape as "Esc".
      { keyLabel: '/', label: 'Search' }, { keyLabel: 'J', label: 'Next row' }, { keyLabel: 'C', label: 'Create shipment(s)', disabled: 'Not on this tab' },
      { keyLabel: '1', label: 'Ready to ship' }, { keyLabel: '2', label: 'Waiting for stock' }, { keyLabel: '3', label: 'On hold' }, { keyLabel: '4', label: 'Snoozed' },
      { keyLabel: 'Esc', label: 'Clear the ticks' },
    ])
    expect(hints.map((h) => `${h.keyLabel} ${h.label}`)).toEqual(['/ Search', 'j Next row', '1–4 Tabs', 'Esc Clear the ticks', 'Shift+click ticks a range'])
  })
})
