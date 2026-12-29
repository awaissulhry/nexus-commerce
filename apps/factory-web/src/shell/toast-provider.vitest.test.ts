import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { useToast, type ToastApi } from '@nexus/ui/components'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { OfficeSessionProvider } from '../lib/session/context'
import type { OfficeSession } from '../lib/session/session'
import type { PortalMe } from '../portal/shell/api'
import { PortalShell } from '../portal/shell/PortalShell'
import { OfficeShell } from './office/OfficeShell'

/**
 * PR-10 (video OFF-11): the chat panel's first toast logged "[nds] useToast() was called with no <ToastProvider> above it" — the
 * office shell mounted no DS ToastProvider, so every `useToast()` under it (the chat panel's New group / New chat with the floor /
 * people of the floor; most office pages) took the DS fallback (packages/ui Toast.tsx: plain text only, a console.error once per
 * page). The portal shell had the same gap. Each shell now mounts the provider once around everything it draws. A second one under it
 * draws a second region at the very same spot, so two messages lie one over the other and the Undo of the lower cannot be pressed: a page
 * under a shell mounts none, and a page a design case also draws with no shell takes `OwnToasts` (lib/undo/place.tsx), which mounts one
 * only when none stands above (held below).
 */

const caught = vi.hoisted(() => ({ path: '/w/BETA/sales/orders', page: null as ToastApi | null, panel: null as ToastApi | null }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }),
  usePathname: () => caught.path,
  useSearchParams: () => new URLSearchParams(''),
}))
// Each shell's chat panel → a probe in its place: it asks for the toast the panel's containers ask for (lib/chat-panel/{groups,bridge,profile}).
vi.mock('./office/chat/OfficeChatPanel', async (importOriginal) => {
  const real = await importOriginal<typeof import('./office/chat/OfficeChatPanel')>()
  const ui = await import('@nexus/ui/components')
  const react = await import('react')
  return {
    ...real,
    OfficeChatPanel: () => {
      caught.panel = ui.useToast()
      return react.createElement('aside', { className: 'pr10-panel-probe' })
    },
  }
})
vi.mock('../portal/shell/chat/PortalChatPanel', async () => {
  const ui = await import('@nexus/ui/components')
  const react = await import('react')
  return {
    PortalChatPanel: () => {
      caught.panel = ui.useToast()
      return react.createElement('aside', { className: 'pr10-panel-probe' })
    },
  }
})

/** The page under the shell asks for the toast too (OrdersListView, the customers' pages, the portal's catalogue …). */
function PageProbe(): ReactElement {
  caught.page = useToast()
  return createElement('p', { className: 'pr10-page-probe' }, 'the page')
}

/**
 * Shows one toast through `api` and says whether the DS FALLBACK drew it: the fallback appends a node to a `.nds-toasts-fallback`
 * host in <body> (the provider's toast only sets its state). A small stand-in <body> catches it, whatever the fallback's
 * once-per-page console.error flag already holds.
 */
function drawnByFallback(api: ToastApi): boolean {
  const drawn: unknown[] = []
  const host = { appendChild: (node: unknown) => void drawn.push(node) }
  const node = () => ({ className: '', textContent: '', setAttribute() {}, remove() {} })
  const page = globalThis as { document?: unknown }
  vi.useFakeTimers()
  page.document = { querySelector: () => host, createElement: node, body: { appendChild: host.appendChild } }
  try {
    api.toast('The new group is open.', 'success')
  } finally {
    delete page.document
    vi.useRealTimers()
  }
  return drawn.length > 0
}

let errors: MockInstance<(...args: unknown[]) => void>
const ndsErrors = (): string[] => errors.mock.calls.map((args) => args.map(String).join(' ')).filter((line) => line.includes('[nds] useToast()'))

beforeEach(() => {
  caught.page = null
  caught.panel = null
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  // The shells read live state over fetch in their effects (none run on the server); a stray call answers 503.
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }))
})
afterEach(() => {
  errors.mockRestore()
  vi.unstubAllGlobals()
  caught.path = '/w/BETA/sales/orders'
})

const COMPANY = { id: 'c-b', code: 'BETA', name: 'Beta works' }
const OFFICE: OfficeSession = {
  user: { id: 'u-sam', email: 'sam@example.com', displayName: 'Sam Sales', locale: 'en' },
  tenant: { id: '0190f0e2-c0c0-7000-8000-0000000000b3', slug: 'demo', name: 'Demo tenant' },
  company: COMPANY,
  companies: [COMPANY],
  sites: [],
  allSites: false,
  permissions: [...new Set([...templateOf('owner')!.permissions, 'threads.read'])],
  mfa: { enabled: false, required: false, satisfied: true },
}

const legal = { name: 'Beta works', lines: ['Via Roma 1'] }
const in8h = new Date(Date.now() + 8 * 3600_000).toISOString()
const PORTAL: PortalMe = {
  user: { id: 'u-bea', email: 'bea@example.com', displayName: 'Bea Buyer', locale: 'en', partnerKind: null, accessUntil: null },
  party: { id: 'p-acme', name: 'Acme', code: 'ACME', kinds: ['CUSTOMER'] },
  company: { id: COMPANY.id, code: COMPANY.code, name: COMPANY.name, legal: { it: legal, en: legal } },
  session: { id: 's-1', createdAt: new Date().toISOString(), idleExpiresAt: in8h, absoluteExpiresAt: in8h, stepUpUntil: null },
  preview: false,
  terms: null,
  termsDue: false,
  permissions: ['portal.home.view', 'portal.salesOrders.view', 'threads.read'],
}

describe('PR-10 — every shell mounts the DS ToastProvider above the page and the chat panel', () => {
  it('the office shell: the chat panel\'s toast and the page\'s are the provider\'s — no fallback, no "[nds] useToast()" console.error', () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        locale: 'en',
        messages: messagesFor('en', ['shell', 'ds-words']),
        children: createElement(OfficeSessionProvider, { session: OFFICE, children: createElement(OfficeShell, { session: OFFICE, company: 'BETA', children: createElement(PageProbe) }) }),
      }),
    )
    expect(html).toContain('pr10-page-probe')
    expect(html).toContain('pr10-panel-probe')
    const fallback = { panel: drawnByFallback(caught.panel!), page: drawnByFallback(caught.page!) }
    expect(ndsErrors()).toEqual([])
    expect(fallback).toEqual({ panel: false, page: false })
  })

  it('the portal shell: the same for the portal\'s chat panel and its pages', () => {
    caught.path = '/p/ACME'
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        locale: 'en',
        messages: messagesFor('en', ['shell', 'portal', 'ds-words']),
        children: createElement(PortalShell, { me: PORTAL, branding: null, children: createElement(PageProbe) }),
      }),
    )
    expect(html).toContain('pr10-page-probe')
    expect(html).toContain('pr10-panel-probe')
    const fallback = { panel: drawnByFallback(caught.panel!), page: drawnByFallback(caught.page!) }
    expect(ndsErrors()).toEqual([])
    expect(fallback).toEqual({ panel: false, page: false })
  })

  it('the check is not blind: a toast with no provider above it is the fallback\'s', () => {
    renderToStaticMarkup(createElement(PageProbe))
    expect(drawnByFallback(caught.page!)).toBe(true)
  })
})

// ── the guard: a route group that can draw a useToast() caller has its shell mount the provider ────────────────────────────────

const SRC = fileURLToPath(new URL('..', import.meta.url))
/** Each route group's shell, the one place its DS ToastProvider stands. A group reaching a caller and missing here fails below. */
const SHELL_OF: Record<string, string> = {
  '(office)': 'shell/office/OfficeShell.tsx',
  '(portal)': 'portal/shell/PortalShell.tsx',
  '(floor)': 'floor/FloorApp.tsx',
  // A page of a link has no shell: its layout takes the place that mounts one of its own.
  '(links)': 'lib/undo/place.tsx',
}
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^'"]*?\bfrom\s+['"](\.[^'"]*)['"]|\bimport\(\s*['"](\.[^'"]*)['"]\s*\)/g
const CALLER = /\buseToast\(\)/
const PROVIDER = /<ToastProvider\b/

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]))
const isCode = (file: string): boolean => /\.tsx?$/.test(file) && !/\.vitest\.test\.tsx?$/.test(file)
const textCache = new Map<string, string>()
const text = (file: string): string => textCache.get(file) ?? (textCache.set(file, readFileSync(file, 'utf8')), textCache.get(file)!)
const importsOf = (file: string): string[] =>
  [...text(file).matchAll(IMPORT)]
    .map((match) => {
      const base = resolve(dirname(file), match[1] ?? match[2]!)
      return [base, `${base}.tsx`, `${base}.ts`, join(base, 'index.tsx'), join(base, 'index.ts')].find((path) => existsSync(path) && statSync(path).isFile() && isCode(path))
    })
    .filter((path): path is string => Boolean(path))

/** Every file a route group's pages and layouts import (relative imports, followed), and the useToast() callers among them. */
function reachOf(group: string): { files: Set<string>; callers: string[] } {
  const files = new Set<string>()
  const queue = walk(join(SRC, 'app', group)).filter(isCode)
  while (queue.length > 0) {
    const file = queue.pop()!
    if (files.has(file)) continue
    files.add(file)
    queue.push(...importsOf(file))
  }
  return { files, callers: [...files].filter((file) => CALLER.test(text(file))).map((file) => relative(SRC, file)) }
}

describe('PR-10 guard — a route group that can draw a useToast() caller has the DS ToastProvider in its shell', () => {
  const groups = readdirSync(join(SRC, 'app')).filter((name) => statSync(join(SRC, 'app', name)).isDirectory())
  const reach = new Map(groups.map((group) => [group, reachOf(group)]))

  it('the walk sees the callers (not vacuous): the chat panel\'s containers under the office and the portal', () => {
    for (const group of ['(office)', '(portal)']) {
      expect(reach.get(group)!.callers).toEqual(expect.arrayContaining(['lib/chat-panel/groups/containers.tsx', 'lib/chat-panel/bridge/containers.tsx']))
    }
  })

  it.each(groups)('%s', (group) => {
    const { files, callers } = reach.get(group)!
    if (callers.length === 0) return
    const shell = SHELL_OF[group]
    expect(shell, `${group} can draw ${callers.join(', ')}: name its shell in SHELL_OF and mount the DS ToastProvider there`).toBeDefined()
    expect(files.has(join(SRC, shell!)), `${shell} is not drawn by ${group}`).toBe(true)
    expect(PROVIDER.test(text(join(SRC, shell!))), `${shell} mounts no DS <ToastProvider> (its group draws ${callers.join(', ')})`).toBe(true)
  })
})

describe('one place for messages: no page under a shell mounts a second provider', () => {
  it('only the shells and lib/undo/place.tsx (its OwnToasts: only when no place stands above) mount <ToastProvider>', () => {
    const mounts = walk(SRC)
      .filter(isCode)
      .filter((file) => PROVIDER.test(text(file).replace(/\/\*[\s\S]*?\*\//g, '')))
      .map((file) => relative(SRC, file))
      .sort()
    expect(mounts).toEqual(['lib/undo/place.tsx', 'portal/shell/PortalShell.tsx', 'shell/office/OfficeShell.tsx'])
    for (const shell of ['portal/shell/PortalShell.tsx', 'shell/office/OfficeShell.tsx']) expect(text(join(SRC, shell))).toMatch(/<ToastProvider>\s*<ToastPlace hrefOf=\{hrefOf\}>/)
  })
})
