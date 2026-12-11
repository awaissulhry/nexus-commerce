import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))
vi.mock('@/lib/workspaces/Link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))

const { ACTION_WIDTH, actionWidthFor, actionWidthToSet } = await import('./queueColumns')

describe('Action column width per tab (boards O02 / O03, measured at 1440)', () => {
  it('is 150 on one-button tabs, 292 on Waiting, 206 on Snoozed and 352 on Snoozed with a short row', () => {
    expect(actionWidthFor('ready')).toBe(150)
    expect(actionWidthFor('waiting')).toBe(292)
    expect(actionWidthFor('held')).toBe(150)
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
