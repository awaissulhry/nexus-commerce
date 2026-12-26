/** Who may do what: the rights by role, from the team of this business. No browser. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'

const state = vi.hoisted(() => ({ at: '/w/business_a/marketing/ads/settings', asked: [] as string[], team: {} as Record<string, unknown> }))
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), usePathname: () => state.at, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }) }))
vi.mock('next/link', () => ({ default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never) }))
vi.mock('@/lib/auth/AuthProvider', async (original) => ({ ...(await original<object>()), usePermission: () => true }))
vi.mock('../campaigns/_manager/read', async (original) => ({ ...(await original<object>()), useRead: (path: string | null) => { if (path) state.asked.push(path); return { data: null, error: null, waiting: false, at: null, again: () => {}, ...(path && /members|team/.test(path) ? state.team : {}) } } }))
const { People } = await import('./People'), draw = () => renderToStaticMarkup(createElement(People))
beforeEach(() => { state.at = '/w/business_a/marketing/ads/settings'; state.asked = []; state.team = {} })

const role = (id: string, key: string, name: string, permissions: string[]) => ({ id, key, name, permissions, isSystem: true, version: 1, description: '' })
const OWNER = role('r1', 'OWNER', 'Owner', []), BUYER = role('r2', 'BUYER', 'Buyer', [FEATURES.adsView, FIELDS.financialsAdspendView]), EMPTY = role('r3', 'GUEST', 'Guest', [FEATURES.adsView])
const member = (id: string, r: typeof OWNER, status = 'active') => ({ id, status, version: 1, user: { displayName: `Person ${id}`, email: `${id}@example.test` }, roles: [{ role: { id: r.id, key: r.key, name: r.name } }] })

it('🔴 with business profiles the roles are read from the team of this business, and drawn', () => {
  state.team = { data: { members: [member('a', OWNER), member('b', BUYER), member('c', BUYER), member('d', EMPTY, 'revoked')], roles: [OWNER, BUYER, EMPTY], invitations: [], canManage: true } }
  const html = draw()
  expect(state.asked).toContain('/workspaces/business_a/members'); expect(state.asked).not.toContain('/team/roles')
  expect(html).toContain('Buyer'); expect(html).toContain('2 people'); expect(html).toContain('1 person'); expect(html).not.toContain('You may not see'); expect(html).not.toContain('Guest')
})
it('without them, as before', () => {
  state.at = '/marketing/ads/settings'; state.team = { data: { roles: [{ key: 'OWNER', id: 'r1', name: 'Owner', permissions: [], isOwner: true, memberCount: 1 }] } }
  expect(draw()).toContain('1 person'); expect(state.asked).toContain('/team/roles')
})
it('🔴 "you may not" only when the server said so; anything else could not be read, and can be read again', () => {
  state.team = { error: 'You may not see this', denied: true }; expect(draw()).toContain('You may not see the roles of this business')
  state.team = { error: 'Nexus did not answer' }; const html = draw(); expect(html).not.toContain('You may not see the roles'); expect(html).toContain('could not be read'); expect(html).toContain('Try again')
})
