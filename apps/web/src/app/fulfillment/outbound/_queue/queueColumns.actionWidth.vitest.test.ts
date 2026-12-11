import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))
vi.mock('@/lib/workspaces/Link', () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never) }))

const { ACTION_WIDTH, actionWidthFor, actionWidthToSet } = await import('./queueColumns')

describe('Action column width per tab (board O02)', () => {
  it('is 150 on one-button tabs, 340 on Snoozed (Create anyway… + Ship what we have + Wake), 280 on Waiting', () => {
    expect(actionWidthFor('ready')).toBe(150)
    expect(actionWidthFor('waiting')).toBe(280)
    expect(actionWidthFor('held')).toBe(150)
    expect(actionWidthFor('snoozed')).toBe(340)
  })
  it('moves a default width to the tab default', () => {
    expect(actionWidthToSet('snoozed', ACTION_WIDTH.one)).toBe(340)
    expect(actionWidthToSet('snoozed', 206)).toBe(340)
    expect(actionWidthToSet('ready', ACTION_WIDTH.snoozed)).toBe(150)
    expect(actionWidthToSet('waiting', ACTION_WIDTH.one)).toBe(280)
    expect(actionWidthToSet('ready', ACTION_WIDTH.waiting)).toBe(150)
  })
  it('leaves the width alone when it already fits the tab', () => {
    expect(actionWidthToSet('ready', 150)).toBeNull()
    expect(actionWidthToSet('snoozed', 340)).toBeNull()
  })
  it('keeps a width a person or a saved view set', () => {
    expect(actionWidthToSet('snoozed', 180)).toBeNull()
    expect(actionWidthToSet('ready', 240)).toBeNull()
  })
})
