'use client'

import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { laterPart } from '../../lib/ahead/later-part'
import { laterWindows } from '../../lib/ahead/later-windows'
import { AnywayHost } from '../../lib/window-shell/view/AnywayHost'
import { ToastProvider } from '@nexus/ui/components'
import { browserApi } from '../../lib/api/browser'
import { signOut } from '../../lib/api/office'
import { readCookie, writeCookie } from '../../lib/cookies'
import { LOCALE_COOKIE } from '../../lib/i18n/locales'
import { ReaderProvider, useLocale } from '../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../lib/session/context'
import { HurtScreen } from '../../areas/production/calls/alarm/HurtScreen'
import { recallScope, rememberScope, SCOPE_COOKIE } from '../../lib/session/scope-memory'
import { companyPrefix, permissionCheck, sellsAbroad, splitOfficePath, usesPart, type OfficeSession } from '../../lib/session/session'
import { recordAddress } from '../../lib/records/record-links'
import { ToastPlace } from '../../lib/undo/place'
import { useRowsInSight } from '../../lib/into-sight/rows-in-sight'
import { usePageFocusStays } from '../../lib/page-focus/page-focus'
import { ListToolsProvider } from '../../areas/_shared/list-tools/ListToolsProvider'
import { ListFilterProvider } from '../../areas/_shared/list-filters/ListFilterProvider' // N33
import { liveBus } from '../live/bus'
import { useLiveStale, useLiveState } from '../live/use-live'
import { useBrowserNetwork } from './use-network' // owr-b-86 (G528)
import { isWindowPage, officeNavFor } from '../nav/office-nav'
import { ownWorkOf, secondDoorsOf, workFirst } from '../nav/own-work'
// owr-b-9 (O13): the person menu's page rows (the designer's Approvals and My tasks) and where her pages sit outside her rail.
import { officePlacesFor, personMenuPages } from '../nav/office-nav'
// gh-b-23 (VS10): the whole manifest names a page the person's menu does not show; an area's address that opened none of its pages.
import { OFFICE_NAV, OFFICE_PAGES, REFUSED_AREA_PARAM } from '../nav/office-nav'
import { actsFor, settingsFor } from '../palette/find-list'
import { BellList } from './bell/BellList'
import { useOwnMenu } from './use-own-menu'
import { useRecordSearch } from '../palette/use-record-search'
import { OfficeScopeProvider, type OfficeScopeValue } from '../scope/scope-context'
import { plantClockOf, scopeOf } from '../scope/scope-model'
import { lastInMenu, SHORT_MENU, shortMenuOf } from '../nav/short-menu'
import { lastPageOf, readLastPages, writeLastPages, type LastPages } from './phone-bar'
import { useBell } from './use-bell'
// F-SA-210 (sales plan N1): the sub-sidebar's counts (owb-fl-lm9: the baskets on the Baskets board; owr-b-4: the menu's numbers in one read).
import { navCountWordsOf, useNavCounts, withNavCountWords } from './use-nav-counts'
import { useT } from '../../lib/i18n/provider'
import { navWithMfaHint } from './mfa-hint'
import { testModeRights } from './test-mode'
import { MailNowProvider } from '../../lib/mail-now/context'
import type { ShellNotices } from './notices'
import { EInvoicingSaidOnTop } from './said-on-top'
import { useShellNotices } from './use-test-mode'
import { OfficeShellView, type OfficeFrame, type SystemBanner } from './view/OfficeShellView'
// F-PR-02: the Production pages' customer filter, carried from page to page.
import { carryParty } from '../../areas/production/_shared/customer/model'
// N18: the eye that hides every amount (for a person who sees any) and its ONE screen mask (the office and its window pages).
import { officeMoneyEye } from '../../lib/money-privacy/eye'
import { MoneyMask } from '../../lib/money-privacy/MoneyMask'
import { readsLists } from '../../lib/i18n/program-lists'
import { DoorMark } from '../../lib/door-mark/DoorMark'
import { personToneOf } from '../../lib/people-picture/model'
import { setPageTimeZone, setPlants, setPlantTimeZone } from '../../lib/i18n/clock'

// A refusal says the right it asks for by its name (lib/i18n/rights.ts), from the words of Admin › Roles.
readsLists('admin')

const { Part: ReadyNext } = laterPart(() => import('../../areas/admin/overview/next/ReadyNext').then((module) => module.ReadyNext), () => null, { quiet: true })

/**
 * The live Office shell: the signed-in person (from the office layout) → the shell's view model. It owns what the view
 * does not: the address (company and page), client-side navigation, the remembered site and company (per person,
 * scope-memory.ts), signing out, and the page language on `<html>` (the person's own, PLT-127).
 * B-W2b-05: the scope every page reads (company and site, `useOfficeScope`), the tab's one live connection, the frame
 * (the Office or a window page; owr-b-21: no print view — `?print=1` is ignored) and the last page per area for the phone person
 * menu's area rows.
 * PR-10 (video OFF-11): the DS ToastProvider, once, around the whole shell (both frames, the page and the chat panel beside it);
 * without it every useToast() here took the DS fallback (plain text, "[nds] useToast() … no <ToastProvider>" in the console). It
 * stands outside the shell's state: the provider hands its readers a new value each time it draws, so inside the shell it would
 * draw every list frame and chat container again on each live tick; here it draws only when a toast comes or goes.
 * ToastPlace (lib/undo): this is the office's ONE place for messages, so no page under it mounts a second; and how a message opens a
 * record ("Shipment SH-12 left": its page in this company).
 */
// The windows an act of the search opens over the page the person is on; loaded at the first press. Every other act opens its own page.
const isOpen = ({ open }: { readonly open: boolean }) => open
const close = ({ onClose }: { readonly onClose: () => void }) => onClose()
const ACT_WINDOWS = {
  newBrand: laterWindows(() => import('../../areas/sales/customers/new-brand/NewBrand').then((module) => module.NewBrand), isOpen, close).Part,
  askToBuy: laterWindows(() => import('../../areas/purchasing/requests/ask/AskAnywhere').then((module) => module.AskAnywhere), isOpen, close).Part,
  newCompany: laterWindows(() => import('../../areas/admin/new-company/NewCompany').then((module) => module.NewCompany), isOpen, close).Part,
} as const
type ActWindow = keyof typeof ACT_WINDOWS

export function OfficeShell(props: OfficeShellProps) {
  const { company } = props
  const hrefOf = useCallback((record: { readonly type: string; readonly id: string; readonly label: string }) => `${companyPrefix(company)}${recordAddress(record, OFFICE_PAGES)}`, [company])
  return (
    <ToastProvider>
      <ToastPlace hrefOf={hrefOf}>
        <OfficeShellInside {...props} />
        <AnywayHost />
      </ToastPlace>
    </ToastProvider>
  )
}

interface OfficeShellProps {
  session: OfficeSession
  company: string
  site?: string | null
  /** What stands above every page, as the server read it (./notices.ts); null: the browser asks. */
  notices?: ShellNotices | null
  /** The strip of the test modes rests on this device (./test-mode-rest.ts), as the server read it with `notices`. */
  testModeRests?: boolean
  children?: ReactNode
}

function OfficeShellInside({ session, company, site: initialSite = null, notices = null, testModeRests = false, children }: OfficeShellProps) {
  // Before anything under it draws: every time of this company's pages is on its clock.
  setPageTimeZone(session.company?.timeZone)
  const router = useRouter()
  const pathname = usePathname() ?? `/w/${company}`
  usePageFocusStays()
  useRowsInSight()
  const search = useSearchParams()
  const locale = useLocale()
  const { path } = splitOfficePath(pathname)
  const person = useMemo(() => ({ tenantId: session.tenant.id, userId: session.user.id }), [session.tenant.id, session.user.id])
  // The site this person last chose in this company (among the sites their roles reach; the layout read it, so the
  // first paint already shows it and a page reads once); then remember this company (and site) for them.
  const [site, setSite] = useState<string | null>(initialSite)
  useEffect(() => {
    const remembered = recallScope(readCookie(SCOPE_COOKIE), person, { companies: [company], sites: session.sites.map((s) => s.id) })
    setSite((current) => (current === (remembered?.site ?? null) ? current : (remembered?.site ?? null)))
  }, [person, company, session.sites])
  useEffect(() => {
    writeCookie(SCOPE_COOKIE, rememberScope(readCookie(SCOPE_COOKIE), person, { company, site }), 400)
  }, [person, company, site])

  // The person's language is the page's (the root layout read the cookie; the next load reads this one).
  useEffect(() => {
    document.documentElement.lang = locale
    if (readCookie(LOCALE_COOKIE) !== locale) writeCookie(LOCALE_COOKIE, locale)
  }, [locale])

  // B-W2b-05 (PLT-008): the company and site every page reads.
  // owr-b-4: read before the counts — the menu's Teams number is the shell's site's board (the Teams page draws that one).
  const scope = useMemo<OfficeScopeValue>(
    () => ({ ...scopeOf({ company: session.company, sites: session.sites, everySite: session.allSites, chosen: site }), setSite }),
    [session.company, session.sites, session.allSites, site],
  )
  // The day a window about people or goods offers is their plant's.
  setPlantTimeZone(plantClockOf(scope))
  setPlants(session.sites)

  // B-W2b-F58: while the person's roles wait for two-factor, one row in words opens Me › Authenticator (mfa-hint.ts).
  // F-SA-210: the counted rows name their count in words for a screen reader (the design system draws the badge from `counts`).
  // owr-b-4: every counted row's words from one map (use-nav-counts.ts NAV_COUNT_WORDS).
  const counts = useNavCounts(company, session.permissions, path, scope.siteId)
  const t = useT('shell')
  const nav = useMemo(
    () => withNavCountWords(navWithMfaHint(workFirst(officeNavFor(permissionCheck(session.permissions)), permissionCheck(session.permissions)), session.mfa), counts, navCountWordsOf(t)),
    [session.permissions, session.mfa, counts, t],
  )
  // owr-b-9 (O13): Today's Approvals and My tasks as person-menu rows for whoever's rail holds no row for them (the designer), and where
  // her pages sit (their head, crumbs and pages button) although her rail is Design + Products. Null for everyone else (= `nav`).
  const menuPages = useMemo(() => personMenuPages(permissionCheck(session.permissions), nav), [session.permissions, nav])
  const places = useMemo(() => {
    const own = officePlacesFor(permissionCheck(session.permissions))
    return own ? navWithMfaHint(own, session.mfa) : undefined
  }, [session.permissions, session.mfa])
  // B-W2a-32: the palette's Records and Exact number groups (GET /search as this company).
  const recordSearch = useRecordSearch({ company, companies: session.companies })
  // B-W2a-40: the bell — unread notifications, one light read, then live (only for a person who reaches Home).
  const bell = useBell(company, session.permissions.includes('home.view'))
  // B-W2b-437: TEST MODE while the carrier (a site) or e-invoicing (a company) of this company is in test mode.
  // B-W2b-F49: for every office person (GET /shell/notices); the rights only hold the links to the settings pages.
  const testModeRightsOf = useMemo(() => testModeRights(permissionCheck(session.permissions)), [session.permissions])
  // B-W2b-F58: the same read says when the local test server hides the bar, and whether it keeps a local mailbox.
  // It comes once in a while, and has a cross (test-mode-rest.ts).
  const { testMode, hide: hideTestMode, saidOnTop, localMailbox, mail } = useShellNotices({ company, companyId: session.company?.id ?? null, person, rights: testModeRightsOf, first: notices, firstRests: testModeRests })
  const banners: SystemBanner[] = testMode ? [testMode] : []
  // Can mail go now, and from which address: every window that sends says it (lib/mail-now).
  const mailNow = useMemo(() => (mail ? { ...mail, href: `${companyPrefix(company)}/admin/connections` } : null), [mail, company])

  // B-W2b-05 (COL-077): the tab's ONE live connection stays open while the Office is (the bell and every page share it).
  useEffect(() => liveBus().subscribe({}), [])
  const live = useLiveState()
  const network = useBrowserNetwork() // owr-b-86 (G528): no network → the live notice says so
  // owr-b-40: a page's background read failed (the page kept what it showed): the quiet line; another page forgets it.
  const stale = useLiveStale()
  useEffect(() => liveBus().clearStale(), [path])

  // B-W2b-05 (PLT-162): the page of each area this person used last (owr-b-3: the phone person menu's area rows open there).
  const personKey = `${person.tenantId}:${person.userId}`
  const [lastPages, setLastPages] = useState<LastPages>({})
  useEffect(() => setLastPages(readLastPages(personKey)), [personKey])
  useEffect(() => {
    const here = SHORT_MENU ? lastInMenu(shortMenuOf(nav, permissionCheck(session.permissions), (part) => usesPart(session, part)), nav, path) : lastPageOf(nav, path)
    if (!here || isWindowPage(path)) return
    setLastPages((current) => {
      if (current[here.area] === here.page) return current
      const next = { ...current, [here.area]: here.page }
      writeLastPages(personKey, next)
      return next
    })
  }, [nav, path, personKey, session])

  // B-W2b-05: the frame — a window page (WINDOW_PAGES) or the Office (owr-b-21: the print view went).
  const frame: OfficeFrame = isWindowPage(path) ? 'window' : 'office'
  // owr-b-3 (R2 A6, B): on a phone the person menu holds the switcher, the search and the areas the phone bar does not hold.
  const phoneMenu = usePhoneWidth()
  // What the search finds by plain words: what this person may start, and the settings they may open.
  const finds = useMemo(() => {
    const can = permissionCheck(session.permissions)
    return [...actsFor(can), ...settingsFor(can, session.company?.id ?? null, (part) => usesPart(session, part))]
  }, [session])
  const ownWork = useMemo(() => ownWorkOf(permissionCheck(session.permissions)), [session.permissions])
  const secondDoors = useMemo(() => secondDoorsOf(permissionCheck(session.permissions)), [session.permissions])
  const [actWindow, setActWindow] = useState<ActWindow | null>(null)
  const ActWindowOf = actWindow ? ACT_WINDOWS[actWindow] : null
  const api = useMemo(() => browserApi({ company }), [company])
  const own = useOwnMenu({ api, nav, path, person, startPage: session.startPage ?? null, locale })
  // N18 (pick 1A): any money grain gets the eye; its choice is kept per person on this device.
  const moneyEye = useMemo(() => officeMoneyEye(session.permissions), [session.permissions])

  // owr-b-33: the company session around the WHOLE shell, not only the page: the shell's own parts read it too — S1's chat host (its
  // client's x-factory-company), the top bar's Chat, the panel and its docked threads (their /w/<company>/… links). Above it sits only the
  // office layout's session, whose company is null in a tenant of several companies (app/(office)/layout.tsx). One provider, one host.
  return (
    <OfficeSessionProvider session={session}>
      {/* A company outside Italy reads its own words where the shared ones name an Italian thing. */}
      <ReaderProvider reader={sellsAbroad(session.company) ? 'abroad' : 'office'}>
      {moneyEye && <MoneyMask person={personKey} />}
      <EInvoicingSaidOnTop.Provider value={saidOnTop}>
      <DoorMark door="office" person={personToneOf(session.user.displayName)} />
      <OfficeShellView
        model={{
          nav,
          path,
          frame,
          live,
          network,
          stale,
          lastPages,
          switcher: { companies: session.companies, company, sites: session.sites, site: scope.siteId, path, limited: scope.limited },
          user: { displayName: session.user.displayName, email: session.user.email },
          tenantTag: tenantTag(session.tenant.id),
          banners,
          localMailbox,
          phoneMenu, // owr-b-3
          menuPages, // owr-b-9
          places, // owr-b-9
          finds,
          own,
          ownWork,
          secondDoors,
          paletteRecords: recordSearch.records,
          bell,
          counts, // F-SA-210
          short: SHORT_MENU ? { rights: session.permissions, parts: session.partsOn ?? null } : undefined,
          catalogue: OFFICE_NAV, // gh-b-23 (VS10)
          refusedArea: search.get(REFUSED_AREA_PARAM), // gh-b-23 (VS10)
          moneyEye, // N18
        }}
        // F-PR-02: a move between two Production pages keeps their one customer filter (`?party=`).
        onNavigate={(href) => router.push(carryParty(href, path, search))}
        onSiteChange={setSite}
        onLanguage={own.onLanguage}
        onStart={own.onStart}
        bellList={(close) => <BellList api={api} prefix={companyPrefix(company)} onClose={close} />}
        onAct={(id) => {
          if (!Object.hasOwn(ACT_WINDOWS, id)) return false
          setActWindow(id as ActWindow)
          return true
        }}
        onPaletteQuery={recordSearch.onQuery}
        onRefresh={() => liveBus().resync()}
        onHideTestMode={hideTestMode}
        // gh-b-23 (VS10): Dismiss drops `?refused=` and keeps every other term of the address.
        onDismissRefused={() => {
          const rest = new URLSearchParams(search.toString())
          rest.delete(REFUSED_AREA_PARAM)
          const query = rest.toString()
          router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
        }}
        onSignOut={() => {
          void signOut(browserApi())
            .catch(() => undefined)
            .finally(() => router.replace('/sign-in'))
        }}
      >
        {/* The pages see the company session (`useOfficeSession`, `useOfficeApi` with its x-factory-company): the provider around the shell. */}
        <OfficeScopeProvider value={scope}>
          {/* B-W2a-23: every list frame's saved views and export. */}
          <ListToolsProvider>
            {/* N33: every list's filter bar. */}
            <ListFilterProvider>
              <MailNowProvider value={mailNow}>{children}</MailNowProvider>
            </ListFilterProvider>
          </ListToolsProvider>
          {/* "Get the factory ready": the way from a point that is done to the next one. */}
          {session.permissions.includes('companies.manage') && (
            <Suspense fallback={null}>
              <ReadyNext />
            </Suspense>
          )}
          {/* A person is hurt on the floor and nobody answers: over whatever page is open. */}
          <HurtScreen />
        </OfficeScopeProvider>
        {ActWindowOf && (
          <Suspense fallback={null}>
            {/* Made here, the page under the window reads again. */}
            <ActWindowOf open onClose={() => setActWindow(null)} onChanged={() => liveBus().resync()} />
          </Suspense>
        )}
      </OfficeShellView>
      </EInvoicingSaidOnTop.Provider>
      </ReaderProvider>
    </OfficeSessionProvider>
  )
}

/** owr-b-3: the screen is a phone's (under 720 px, the shell's phone rule): false on the server and until the first effect. */
function usePhoneWidth(): boolean {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const list = window.matchMedia('(max-width: 719px)')
    const onChange = () => setPhone(list.matches)
    onChange()
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [])
  return phone
}
