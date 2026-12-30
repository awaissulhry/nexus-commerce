import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../../lib/session/context'
import type { OfficeSession } from '../../../lib/session/session'
import { whenRead } from '../../../lib/when-read'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { EnrolWizard, PrinterModal } from '../devices/view/DeviceDialogs'
import { COMPANIES, PREFIX, SITES } from '../shared/fixtures'
import { EMPTY_SETUP, NO_PHONES } from './fixtures'
import { readyLists, type OverviewFacts, type Read } from './model'

/**
 * "Get the factory ready" opens windows by their address. Every one of them is walked here: the page is drawn the way the browser first draws
 * it, before one list is read. No window may stand there with a box that shows a choice and holds nothing: it waits (lib/when-read), or it
 * needs no list. A new point with a window comes into this walk by itself, and fails until it is named below.
 */

const at = vi.hoisted(() => ({ href: '/w/SEED' }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => at.href.split(/[?#]/)[0]!,
  useSearchParams: () => new URLSearchParams(at.href.split('#')[0]!.split('?')[1] ?? ''),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined, back: () => undefined, forward: () => undefined }),
}))
// A window is drawn where it stands, so its fields can be read.
vi.mock('react-dom', async (original) => ({ ...(await original<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

const company = COMPANIES[0]!
const ref = { id: company.id, code: company.code, name: company.legalName }
const session: OfficeSession = {
  user: { id: 'user-1', email: 'owner@example.com', displayName: 'Seed Owner', locale: 'en' },
  tenant: { id: 'tenant-1', slug: 'seed', name: 'Seed' },
  company: ref,
  companies: [ref],
  sites: [],
  allSites: true,
  permissions: templateOf('owner')!.permissions,
  mfa: { enabled: true, required: false, satisfied: true },
} as OfficeSession

/** The page behind each address, as the app loads it. */
const PAGES: Readonly<Record<string, () => Promise<ComponentType>>> = {
  '/admin': async () => (await import('./AdminOverview')).AdminOverview,
  '/admin/companies': async () => (await import('../companies/CompaniesPage')).CompaniesPage,
  '/admin/devices': async () => (await import('../devices/DevicesPage')).DevicesPage,
  '/admin/users': async () => (await import('../users/UsersPage')).UsersPage,
  '/admin/privacy': async () => (await import('../privacy/PrivacyPage')).PrivacyPage,
  '/products/styles': async () => (await import('../../products/styles/list/StylesPage')).StylesPage,
  '/sales/price-lists': async () => (await import('../../sales/pricelists/list/PriceListsPage')).PriceListsPage,
  '/sales/customers': async () => (await import('../../sales/customers/CustomersPage')).CustomersPage,
  '/people/structure': async () => (await import('../../people/structure/StructurePage')).StructurePage,
  '/production/settings': async () => (await import('../../production/settings/FloorRulesPage')).FloorRulesPage,
}

const ok = <T,>(value: T): Read<T> => ({ state: 'ok', value })
const BARE: OverviewFacts = { companies: ok([company]), setup: ok(EMPTY_SETUP), identities: ok([]), devices: ok([]), printers: ok([]), printing: ok(true), privacy: ok([{ company: { id: company.id, name: company.legalName }, duties: ['portalTerms', 'workerNotice', 'dpia'].map((key) => ({ key, done: false })) }]), accounts: ok([]), workers: ok([]), phones: ok({ switchedOn: true, line: NO_PHONES }), later: ok({ ids: [], may: true }) }
/** Every window the list opens for a factory that has nothing, or no company yet, or a company without a site. */
const doors = [
  ...new Set(
    [BARE, { ...BARE, companies: ok([]) }, { ...BARE, companies: ok([{ ...company, sites: [] }]) }, { ...BARE, setup: ok({ ...EMPTY_SETUP, products: { count: 1, may: true, ready: true, stopped: null } }) }]
      .flatMap((facts) => { const lists = readyLists(facts as OverviewFacts, 0, PREFIX, OFFICE_PAGES); return [...lists.road, ...lists.order, ...lists.floor] })
      .flatMap((point) => (point.action && /[?&](?:new|enrol|write|site|price|card)=/.test(point.action.href) ? [point.action.href] : [])),
  ),
]

const draw = (node: ReturnType<typeof createElement>) =>
  renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'admin', 'lists', 'ds-words', 'parties', 'records', 'factory-setup', 'settings-page', 'products', 'styles', 'pricelists', 'privacy', 'people-structure', 'production-settings']) }, createElement(OfficeSessionProvider, { session }, node)))
/** The boxes to choose from that hold nothing: no choice in them is the chosen one. */
const hollow = (html: string): string[] => (html.match(/<select[\s\S]*?<\/select>/g) ?? []).filter((box) => !box.includes('selected=""'))

describe('the windows of "Get the factory ready"', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))

  it('are all known here', () => {
    expect(doors.map((href) => href.slice(PREFIX.length).replace(/company=[^&]+/, 'company=…')).sort()).toMatchInlineSnapshot(`
      [
        "/admin/companies?new=site&company=…",
        "/admin/devices?enrol=1",
        "/admin/devices?mode=printers&new=printer",
        "/admin/privacy?company=…&view=dpia&card=paper",
        "/admin/privacy?company=…&write=PORTAL_TERMS",
        "/admin/privacy?company=…&write=WORKER_FLOOR",
        "/admin/users?audience=floor&new=worker",
        "/admin?new=company",
        "/people/structure?new=team",
        "/production/settings?site=0190f0e2-2222-7000-8000-000000000001&card=names",
        "/products/styles?new=1",
        "/sales/customers?new=1",
        "/sales/price-lists?price=1",
      ]
    `)
    for (const href of doors) expect(Object.keys(PAGES), href).toContain(href.slice(PREFIX.length).split(/[?#]/)[0])
  })

  it.each(doors.map((href) => [href.slice(PREFIX.length), href] as const))('%s: nothing stands there half made before the lists are read', async (_name, href) => {
    at.href = href
    const Page = await PAGES[href.slice(PREFIX.length).split(/[?#]/)[0]!]!()
    expect(hollow(draw(createElement(Page)))).toEqual([])
  })

  it('a window waits for every list it starts from; an empty list is read', () => {
    expect([whenRead('printer', null), whenRead('printer', undefined), whenRead(null, []), whenRead('printer', [], null)]).toEqual([null, null, null, null])
    expect([whenRead('printer'), whenRead('printer', []), whenRead('printer', [1], [])]).toEqual(['printer', 'printer', 'printer'])
  })

  const sites = [{ id: SITES[0]!.id, name: SITES[0]!.name, companyId: company.id, stations: [], lines: [] }]
  it('made with one site, a printer is saved with one press: the site, a code, a name and labels that hold the garment label are in it', () => {
    const html = draw(createElement(PrinterModal, { dialog: { kind: 'new', siteId: null }, printers: [], sites, busy: false, problem: null, onClose: () => undefined }))
    expect(hollow(html)).toEqual([])
    for (const words of ['value="Label printer 1"', 'value="LBL-1"', 'value="100"', 'value="150"', 'For the technician']) expect(html).toContain(words)
    // Small words for who is not a technician.
    expect(html.replace(/<[^>]*>/g, ' ')).not.toMatch(/relay|ZPL/i)
    expect(hollow(draw(createElement(EnrolWizard, { model: { step: 'where' }, sites, busy: false, problem: null, onClose: () => undefined })))).toEqual([])
  })
})
