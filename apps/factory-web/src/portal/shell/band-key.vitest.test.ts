import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { bandKeyOf, type PortalBand } from './frame'

/**
 * owb-po-f4 (S4's browser golden run, shared-asks 2026-11-29 00:20): the portal order page could not load in the browser's development
 * build — "Converting circular structure to JSON … property 'Provider' closes the circle" in `usePortalBand`. The band holds React
 * elements (a tab's dot, a button's icon) and there an element carries its owner, a circular fiber. The key now counts an element by
 * what it draws. Run through heavy.sh.
 */

/** An element as the development build hands it over: its owner a circular object (as a fiber is). */
const owned = (element: ReturnType<typeof createElement>) => {
  const fiber: Record<string, unknown> = { tag: 0 }
  fiber.return = { child: fiber, Provider: fiber }
  return { ...element, _owner: fiber }
}

const bandWith = (icon: unknown, dot: unknown): PortalBand => ({
  title: 'Your order 12',
  actions: [{ id: 'ask', label: 'Ask for a change…', variant: 'primary', size: 'lg', phone: 'band', icon: icon as never, onClick: () => undefined }],
  tabs: { label: 'Order', active: 'overview', items: [{ id: 'overview', label: 'Overview', href: '#overview', count: dot as never }] },
})

describe('owb-po-f4 — the band’s key holds no element’s owner', () => {
  it('a band with owned elements (icon, tab dot) keys without throwing; the plain JSON of the same band throws (the premise)', () => {
    const band = bandWith(owned(createElement(ArrowLeftRight, { size: 16, 'aria-hidden': true })), owned(createElement('i', { className: 'fw-ptab-dot t-pink', role: 'img', 'aria-label': 'It needs you' })))
    expect(() => JSON.stringify(band, (name, value) => (typeof value === 'function' ? `fn:${name}` : value))).toThrow(/circular/i)
    expect(() => bandKeyOf(band)).not.toThrow()
  })

  it('the key follows what an element draws: a new dot tone or another icon is a new key; the same drawing the same key', () => {
    const dot = (tone: string) => owned(createElement('i', { className: `fw-ptab-dot t-${tone}`, role: 'img', 'aria-label': 'It needs you' }))
    const icon = owned(createElement(ArrowLeftRight, { size: 16, 'aria-hidden': true }))
    expect(bandKeyOf(bandWith(icon, dot('pink')))).toBe(bandKeyOf(bandWith(owned(createElement(ArrowLeftRight, { size: 16, 'aria-hidden': true })), dot('pink'))))
    expect(bandKeyOf(bandWith(icon, dot('pink')))).not.toBe(bandKeyOf(bandWith(icon, dot('yellow'))))
    expect(bandKeyOf(bandWith(icon, dot('pink')))).not.toBe(bandKeyOf(bandWith(owned(createElement('svg', { width: 16 })), dot('pink'))))
    expect(bandKeyOf(null)).toBe('null')
  })

  it('usePortalBand keys with it', () => {
    expect(readFileSync(new URL('./frame.tsx', import.meta.url), 'utf8')).toContain('const key = bandKeyOf(band)')
  })
})
