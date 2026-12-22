/**
 * Easy send PR 3 — a new, changed or cancelled order shows in the Ship queue by itself. The page is drawn on the server
 * (no DOM here) with the order-events hook replaced: what it subscribes to, and what it reads when the hook calls back.
 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ subscribe: vi.fn() }))
vi.mock('@/hooks/use-order-events-refresh', () => ({ useOrderEventsRefresh: m.subscribe }))
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('tab=waiting&channel=AMAZON') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/workspaces/Link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }))
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ status: 'authed', has: () => true }) }))
vi.mock('../_shell/OutboundShell', () => ({ OutboundFrame: ({ children }: { children?: ReactNode }) => createElement('main', null, children) }))

const { default: ShipQueueClient } = await import('./ShipQueueClient')

const read = vi.fn(async (_url: string) => new Response('{}', { status: 200 }))
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('fetch', read) })
afterEach(() => vi.unstubAllGlobals())

describe('the Ship queue follows the orders', () => {
  it('listens for new, changed and cancelled orders', () => {
    renderToStaticMarkup(createElement(ShipQueueClient))
    expect(m.subscribe).toHaveBeenCalled()
    expect([...m.subscribe.mock.calls[0][1].eventTypes].sort()).toEqual(['order.cancelled', 'order.created', 'order.updated'])
  })

  it('on an event it reads the same view again (tab and filters), and Today', () => {
    renderToStaticMarkup(createElement(ShipQueueClient))
    m.subscribe.mock.calls[0][0]()
    const urls = read.mock.calls.map(([url]) => new URL(url, 'http://nexus.test'))
    expect(urls.map((u) => u.pathname)).toEqual(['/api/fulfillment/outbound/pending-orders', '/api/fulfillment/outbound/today'])
    expect(urls[0].searchParams.get('tab')).toBe('waiting')
    expect(urls[0].searchParams.get('channel')).toBe('AMAZON')
  })
})
