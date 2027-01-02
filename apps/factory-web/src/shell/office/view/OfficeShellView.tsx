'use client'

import { forwardRef, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Bell, Eye, EyeOff, Home, Languages, LogOut, Mail, Monitor, Moon, Search, Sun, UserRound, X } from 'lucide-react'
import { Banner, DetailPopover, Menu, SearchTrigger, Tabs, type MenuItemDef, type TabLinkComponent } from '@nexus/ui/components'
import { BottomBar } from '@nexus/ui/components/BottomBar/index'
import { DetailHeader, PHONE_TOUCH_CLASS, PhoneTouchProvider, WorkspaceSubheader, type WorkspaceSubheaderProps } from '@nexus/ui/patterns'
import { AppRail, areaSubNavGroups, findAreaNavPlace, type AreaNav, type AreaNavArea, type AreaNavItem, type RailLinkProps } from '@nexus/ui/patterns/shell/index'
import '../../../areas/_shared/record-frame/record-frame.css'
import '@nexus/ui/patterns/shell/app-rail.css'
import { Button, ToolbarButton, TooltipPortalProvider } from '@nexus/ui/primitives'
import { useScopedT, useT } from '../../../lib/i18n/provider'
import { companyPrefix } from '../../../lib/session/session'
import { useHeadLine } from '../../../lib/head-line/head-line'
import { useHeadRoom } from '../../../lib/head-room/head-room'
import { useTheme } from '../../../lib/theme/use-theme'
import { useMoneyHidden } from '../../../lib/money-privacy/use-money-hidden' // N18: the eye
import { bellWords, type BellState } from '../../../areas/home/notifications/model'
import type { LiveState } from '../../live/bus'
import { liveNoticeOf, type BrowserNetwork } from '../network'
import { isWindowPage, palettePages, translateNav } from '../../nav/office-nav'
import { officePageHead } from '../../nav/office-nav' // gh-b-23 (VS10)
import type { Findable } from '../../palette/find-list'
import type { PaletteRecords } from '../../palette/palette-model'
import { TODAY, type StartHere } from '../../scope/start/start-page'
import { CommandPaletteView } from '../../palette/view/CommandPaletteView'
import { CompanySwitcherView, switcherMenuItems, type CompanySwitcherViewModel } from '../../switcher/view/CompanySwitcherView'
import type { Locale } from '../../../lib/i18n/locales'
import '../bell/bell.css'
import { MFA_HINT_ID } from '../mfa-hint'
import { areaTabHref, phoneBarOf, type LastPages } from '../phone-bar'
import { litRowOf, railRowsOf } from '../../nav/own-work'
import { areaDoorOf, placeTabs, shortHeadOf, shortMenuOf, shortSubKey } from '../../nav/short-menu'
import { navRowDoorOf } from '../use-nav-counts' // FR-12 (R2 #20): the Incoming row opens its "to answer" rows
import '../office-shell.css'
import '../../../lib/band/band-row.css' // N17: the header row of both doors
import '../../../lib/head-line/head-line.css'
import '../../../lib/people-picture/person-tone.css' // owr-b-62: the person's own colour
import { useDoorMark } from '../../../lib/door-mark/DoorMark'
import { personToneClass, personToneOf } from '../../../lib/people-picture/model'
// ---- B-TH-213: the record band slot (a record page draws its band in the area band row) ----
import { BandSlotContext, useBandSlotHost } from '../band-slot'
import { TopLinesContext } from '../top-lines'
// B-W2b-F41: the rail's and the area navigation's own words (the ds-words catalogue).
import { dsLabels } from '../../../lib/i18n/ds-labels'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { useLocale } from '../../../lib/i18n/provider'
// ---- owr-b-3 (plan § 1 group 2 "Office top bar"; R2 A1–A6): Chat + its count (S1's slots), the letters avatar, the phone's person menu
import { initialsOf } from '../../../lib/initials/initials'
import { needsCompanySearch } from '../../scope/switcher-search'
import { CompanyFinder } from '../../scope/view/CompanyFinder'
import { companySwitchHref } from '../../switcher/switcher-model'
import { OfficeChatButton } from '../chat/OfficeChatButton'
import { OfficeChatPanel, OfficeChatPanelHost } from '../chat/OfficeChatPanel'
import { useRememberPlace } from '../../../lib/record-frame/place-names' // owr-b-59
import { readsLists } from '../../../lib/i18n/program-lists'
import { Kbd } from '../../../lib/keys/keys'

readsLists('ds-words')
// ---- end owr-b-3

/**
 * SCR-003 — the Office shell (PLT-160, PLT-173; A2 §1, §2.1). Composed from design-system parts only:
 *  - top bar: the brand, the company and site switcher (SCR-002), the search field that opens the palette (SCR-004,
 *    also ⌘K / Ctrl K), then — owr-b-3 (plan § 1 group 2, R2 A1–A6; prototype ui.js `officeShell`) — Chat with its word and a red
 *    count (S1's panel and count: shell/office/chat/), the bell with how many are not read (its name says it in words too; opens the
 *    small list of what is new, shell/office/bell/), and the person = the letters avatar + the name, whose menu holds profile, the
 *    local mailbox, Language, "Start with this page", Light or dark (the theme left the top bar) and sign out. On a phone: F · Chat · bell · letters; the switcher and the search are the person
 *    menu's first rows;
 *  - system banners under it: TEST MODE while a fake or sandbox connection is active;
 *  - the main sidebar: the DS `AppRail`, one row per area the person may open (areas/<area>/nav.ts);
 *  - the area's sub-sidebar, as Commerce's Settings and product studio have it: the DS `WorkspaceSubheader` (NOT
 *    `pinned`) — a band on top of the page with the toggle BUTTON at its start and the page's place beside it (a dense
 *    `DetailHeader`: the page as its title; owr-b-12: no area word as its meta, as the design's head). The button opens the area's
 *    pages as an overlay from the left, under the top bar and beside the rail; there is no permanent column. Enter
 *    opens it, Esc closes it and the focus goes back to the button; choosing a page closes it. The same on a phone.
 *    owb-of-lm23 — the Owner, 2026-11-28 22:14 (as on 2026-10-28): "it isn't supposed to be a vertical bar along the left side of
 *    the page. It's supposed to be a button just next to the heading, like it's on nexus-commerce": never docked, at any size
 *    (owb-of-lm18's PC column is undone; heading-button.vitest holds it);
 *  - on a phone (under 720 px) no rail: the DS `BottomBar` — owr-b-3 (plan § 1 group 2, R2 B; was B-W2b-05's area tabs + More):
 *    four fixed PAGE tabs, Today · Orders · Baskets · Shipping, the ones the person may open (phone-bar.ts), and NO More; every other
 *    area is a row of the person menu on a phone, opening the area's page used last.
 * B-W2b-05 also: the band says the tab's live state; a WINDOW page (office-nav WINDOW_PAGES) is drawn in window mode — no rail,
 * no Pages, no bottom bar: a slim bar with Back to Office, the page's name, the company and site, the live state and Close — and its
 * navigation row opens it in a new tab. owr-b-21 (the Owner, 2026-11-30: "Why do I still find the print option …"; the design draws
 * no Print in any band, prototype ui.js:164-168): no Print in the band and no print view — `?print=1` on an address is ignored.
 * Standard (office) density. The page itself is `children`, inside `<main id="main-content">`.
 */

/** Which frame the page is drawn in (B-W2b-05; owr-b-21: the print frame went). */
export type OfficeFrame = 'office' | 'window'

export interface SystemBanner {
  id: string
  kind: 'test-mode'
  /** B-W2b-437: the sites whose carrier is in test mode (labels marked TEST, nothing sent; shell/office/test-mode.ts). */
  carrierSites: readonly string[]
  /** B-W2b-437: the companies whose e-invoicing is in test mode (nothing reaches SDI). */
  eInvoicingCompanies: readonly string[]
  /** Mails go out for real while a test mode is on: the band says so, nobody shall think that nothing reaches a customer. */
  mailIsReal: boolean
  /** Each line links to the page where that test mode is switched, when the person may open it. */
  links: { carrier: boolean; eInvoicing: boolean }
}

export interface OfficeShellViewModel {
  /** The navigation this person may open (`officeNavFor`); labels are message keys. */
  nav: AreaNav
  /** The current page without `/w/<company>`. */
  path: string
  /** B-W2b-05: the frame (default the Office). */
  frame?: OfficeFrame
  /** B-W2b-05 (COL-077): the tab's live connection, said in the band (absent: not said, as in most design cases). */
  live?: LiveState
  /** owr-b-86 (G528): the browser's network; offline → the live notice says "No network". Absent: online. */
  network?: BrowserNetwork
  /** owr-b-40: a page's background read failed and the page kept what it showed: the quiet "Couldn't refresh — Retry". */
  stale?: boolean
  /** B-W2b-05 (PLT-162): the page of each area the person used last (owr-b-3: the phone person menu's area rows open there). */
  lastPages?: LastPages
  /** The short menu (nav/short-menu) with the parts the company uses (null: not known, nothing is hidden). Absent: the rows of today. */
  short?: { readonly rights: readonly string[]; readonly parts: readonly string[] | null }
  switcher: CompanySwitcherViewModel
  user: { displayName: string; email: string }
  /** The signed-in tenant's label tag (the palette refuses another factory's labels). */
  tenantTag: string | null
  banners: readonly SystemBanner[]
  /** B-W2b-F58: the API keeps a local mailbox (the Owner's local test server only): the person menu opens its page. */
  localMailbox?: boolean
  /**
   * owr-b-3 (R2 A6, B): the screen is a phone's (under 720 px; the container measures it): the person menu's first rows are the
   * company and site switcher and the search (the phone top bar has neither), then the areas the phone bar does not hold.
   */
  phoneMenu?: boolean
  /**
   * owr-b-9 (O13): the person menu's page rows (office-nav `personMenuPages`: Today's Approvals and My tasks for a person whose rail
   * holds no row for them — the Factory designer, whose rail is Design + Products; the bell opens Notifications). Labels are message
   * keys. Absent or empty: none (everyone else reaches them under Today).
   */
  menuPages?: readonly AreaNavItem[]
  /**
   * owr-b-9 (O13): where the person's pages sit (office-nav `officePlacesFor`) when their rail leaves areas out — the Factory designer:
   * her rail is Design + Products, yet Approvals, My tasks, Notifications and an order keep their head, crumbs and pages button. Labels
   * are message keys. Absent: `nav` (everyone else).
   */
  places?: AreaNav
  /** Badge counts by key (`approvals.waiting`); W0 has none. */
  counts?: Readonly<Record<string, number>>
  /** What the search finds besides records and pages: the acts and the settings of this person (palette/find-list), company-free. Absent: none. */
  finds?: readonly Findable[]
  /** The pages of the person's own work, for an empty place of the phone's bar (nav/own-work.ts `ownWorkOf`). Absent: none. */
  ownWork?: readonly string[]
  /** Pages with an icon of their own under their area's (nav/own-work.ts `secondDoorsOf`). Absent: none. */
  secondDoors?: readonly string[]
  /** The person's own choices in their menu (use-own-menu.ts). Absent: their rows are not drawn (a design case of another part). */
  own?: { readonly nextLocale: Locale; readonly here: StartHere | null; /** A message key. */ readonly starts: string } | null
  /** Open the palette at once (design fixtures). */
  paletteOpen?: boolean
  /** Open the area's navigation at once (design fixtures). */
  areaNavOpen?: boolean
  paletteQuery?: string
  /** B-W2a-32: what the record search answered for the palette (absent: no record search, as in the shell's cases). */
  paletteRecords?: PaletteRecords | null
  /**
   * B-W2a-40: the bell — the person's unread notifications (mentions, assignments, approvals, alerts, records they
   * follow), with how many they are in the kit's blue count (the red one is the chat's); gone when all are read. Absent or null: no bell (a
   * person who does not reach Home). An unknown count shows no number, never 0.
   */
  bell?: BellState | null
  /**
   * gh-b-23 (VS10): the whole office manifest (OFFICE_NAV, before any person's filter; labels are message keys): a page the
   * person's menu does not show still names itself in the band (office-nav `officePageHead`). Absent: only the person's own.
   */
  catalogue?: AreaNav
  /**
   * gh-b-23 (VS10): an area's own address opened none of its pages for this person and landed here (`?refused=<area id>`, office-nav
   * `officeEntryOf`): the page says "You cannot see <area>" once, never a silent landing. Absent or null: nothing.
   */
  refusedArea?: string | null
  /**
   * N18 (the Owner, 2026-12-17; pick 1A): the eye that hides or shows every amount on the screen (lib/money-privacy), for a person
   * who holds ANY money grain (eye.ts `officeMoneyEye`). Absent or false: no eye.
   */
  moneyEye?: boolean
}

export interface OfficeShellViewProps {
  model: OfficeShellViewModel
  children?: ReactNode
  /**
   * Client-side navigation for a plain click and for the palette (the live shell's router). Absent: links load the page
   * and the palette only closes (the design index).
   */
  onNavigate?: (href: string) => void
  onSiteChange?: (site: string | null) => void
  onSignOut?: () => void
  /** The language of the app, and the page to begin with (the person's menu). */
  onLanguage?: () => void
  onStart?: () => void
  /** The bell's small list (absent: the bell opens the page, as in the design cases). */
  bellList?: (close: () => void) => ReactNode
  /** An act of the search: true when its window opens over this page. */
  onAct?: (id: string) => boolean
  /** B-W2a-32: the palette's field changed (the container searches the records). */
  onPaletteQuery?: (query: string) => void
  /** owr-b-40: the quiet line's Retry (the live shell: every page reads again). */
  onRefresh?: () => void
  /** The cross of the TEST MODE strip: it rests for a week (test-mode-rest.ts). */
  onHideTestMode?: () => void
  /** gh-b-23 (VS10): Dismiss on the "You cannot see <area>" note (the live shell drops `?refused=` from the address). */
  onDismissRefused?: () => void
}

/** How many pages an area has for this person: with one, no button opens them. */
const pagesOf = (area: AreaNavArea): number => (area.sections ?? []).reduce((sum, section) => sum + section.items.reduce((rows, item) => rows + 1 + (item.children?.length ?? 0), 0), 0)

/** The small words under each row of the short menu. */
const withSmallWords = (groups: WorkspaceSubheaderProps['groups'], words: ((key: string) => string) | null): WorkspaceSubheaderProps['groups'] =>
  words ? groups.map((group) => ({ ...group, items: group.items.map((item) => (item.id.startsWith('short-') ? { ...item, description: words(`shell:${shortSubKey(item.id)}`) } : item)) })) : groups

/** A tab of a page is a link; a page that is a window of its own (the planning board) opens in a new tab. */
const TabLink: TabLinkComponent = ({ href, children, ...rest }) => {
  const apart = isWindowPage(href.replace(/^\/w\/[^/]+/, ''))
  return (
    <Link href={href} {...rest} {...(apart ? { target: '_blank', rel: 'noopener' } : {})}>
      {children}
    </Link>
  )
}

/** Next's Link for the DS rail and bottom bar (they take the app's link). */
const ShellLink = forwardRef<HTMLAnchorElement, RailLinkProps & { onClick?: () => void }>(function ShellLink({ href, children, ...rest }, ref) {
  return (
    <Link ref={ref} href={href} {...rest}>
      {children}
    </Link>
  )
})

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

export function OfficeShellView({ model, children, onNavigate, onSiteChange, onSignOut, onLanguage, onStart, bellList, onAct, onPaletteQuery, onRefresh, onHideTestMode, onDismissRefused }: OfficeShellViewProps) {
  useDoorMark('office', personToneOf(model.user.displayName))
  const t = useT('shell')
  const named = useScopedT('shell')
  // B-W2b-F41: AppRail's and WorkspaceSubheader's words in the person's language, read from the catalogue as
  // lib/i18n/ds-parts reads them (the frame loads `shell` only, and imports nothing from ds-parts, which brings the grid).
  const locale = useLocale()
  const ds = useMemo(() => dsLabels(createTranslator(locale, CATALOGUE[locale]['ds-words'] ?? {}), locale), [locale])
  // B-W2b-437: the TEST MODE banner names its sites and companies as a list in the person's language ("A1, A2 e A3").
  const listOf = (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
  const { mode, cycleTheme } = useTheme()
  const money = useMoneyHidden() // N18
  const [paletteOpen, setPaletteOpen] = useState(model.paletteOpen ?? false)
  const [areaNavOpen, setAreaNavOpen] = useState(false)
  const [phoneFinder, setPhoneFinder] = useState(false) // owr-b-3: the company finder opened from the phone's person menu
  // The overlay sits under the top bar and beside the rail: the subheader measures them (as Commerce's Settings).
  const topBar = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useHeadRoom(body, '.fw-office-page', '.fw-office-subheader', model.path)
  useHeadLine(body, '.fw-office-page', '.fw-office-subheader', '.fw-rcf-dband, .back', model.path)
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()

  const prefix = companyPrefix(model.switcher.company)
  const toHref = (address: string) => `${prefix}${address}`
  const fullPath = toHref(model.path === '/' ? '' : model.path)
  const nav = useMemo(() => translateNav(model.nav, named), [model.nav, named])
  // owr-b-9 (O13): the page's place comes from `places` when the rail leaves areas out (the designer), else from the rail's navigation.
  const places = useMemo(() => (model.places ? translateNav(model.places, named) : nav), [model.places, nav, named])
  const place = findAreaNavPlace(places, model.path)
  // owr-b-59 (row 2; P backWord: a page's menu label): a menu page names itself ("Teams", "Our warehouses"); a record under it gets
  // its list's label WEAKLY ("Materials", P listPageOf) — never over the record's own name (an order's number, written first)
  const menuPage = place?.item && (place.item.href.replace(/\/+$/, '') || '/') === (model.path.replace(/\/+$/, '') || '/') ? place.item : null
  useRememberPlace(place?.item ? fullPath : null, place?.item?.label, menuPage === null)
  const area = place?.area
  // The page's place (the crumbs): its name as the band's title. A record under a page keeps the page's name; the record page draws
  // its own header below. owr-b-12 (12.5 B-1; prototype ui.js:167 bandHTML: a list head is its `<h1>` title alone — "Today", "Orders"):
  // the area word beside the title ("Today  Today", "Orders  Sales") went — no Owner rule or walk asked for it (#851's crumbs meta).
  // gh-b-23 (glitch hunt 2026-12-07, S2 visual review VS10): a page the person's menu does not show named the AREA ("Admin" on Companies
  // & sites, "Sales" on Quotes, "Today" on Mail to sort) or drew no head at all (an area not on their rail). Now it names itself from
  // the whole manifest (office-nav `officePageHead`); the pages button opens the person's own rows of that area, else the band holds the
  // title alone (`alone`: no button that opens nothing).
  const catalogue = useMemo(() => (model.catalogue ? translateNav(model.catalogue, named) : null), [model.catalogue, named])
  // The menu that is drawn: today's rows, or the short menu made from them (nav/short-menu.ts). Pages, search and phone tabs stay today's.
  const { short } = model
  const holds = (right: string) => short?.rights.includes(right) ?? false
  const uses = (part: string) => short?.parts == null || short.parts.includes(part)
  const menu = useMemo(() => (short ? translateNav(shortMenuOf(model.nav, holds, uses), named) : nav), [short, model.nav, nav, named])
  const menuPlaces = useMemo(() => (short && model.places ? translateNav(shortMenuOf(model.places, holds, uses), named) : short ? menu : places), [short, model.places, menu, places, named])
  const lit = short ? findAreaNavPlace(menuPlaces, model.path) : place
  const head = short ? shortHeadOf(menuPlaces, catalogue ?? places, model.path) : officePageHead(places, catalogue, model.path)
  const tabs = short ? placeTabs(model.places ?? model.nav, uses, model.path) : []
  // An icon opens the page the person used last in that area; the icon of the area they are in opens its first page.
  const doorOf = (area: AreaNavArea): string => (area.id === lit?.area.id ? area.href : short ? areaDoorOf(menu, nav, model.lastPages ?? {}, area) : areaTabHref(nav, model.lastPages ?? {}, area.href))
  // The short menu has rows of its own: no second icon there.
  const seconds = short ? [] : (model.secondDoors ?? [])
  const here = head?.title ?? ''
  const headArea = head?.area ?? null
  const alone = head !== null && (headArea === null || pagesOf(headArea) === 1)
  const count = (key: string) => model.counts?.[key]
  const pages = useMemo(() => palettePages(model.nav).map((page) => ({ ...page, href: `${prefix}${page.href}` })), [model.nav, prefix])
  const finds = useMemo(() => (model.finds ?? []).map((entry) => ({ ...entry, href: `${prefix}${entry.href}` })), [model.finds, prefix])
  const frame = model.frame ?? 'office'
  // owr-b-3 (R2 B): the phone's four fixed page tabs (the ones the person may open) and the areas they leave to the person menu.
  const phone = useMemo(() => phoneBarOf(nav, named, model.ownWork), [nav, named, model.ownWork])
  // The areas the phone's four tabs do not hold, each with the page used last in it.
  const phonePlaces = useMemo(() => {
    if (!short) return phone.places.map((entry) => ({ ...entry, href: areaTabHref(nav, model.lastPages ?? {}, entry.href) }))
    const held = new Set(phone.bar.areas.map((entry) => findAreaNavPlace(menu, entry.href)?.area.id))
    return menu.areas.filter((entry) => !held.has(entry.id)).map((entry) => ({ id: entry.id, label: entry.label, icon: entry.icon, href: areaDoorOf(menu, nav, model.lastPages ?? {}, entry) }))
  }, [short, phone, menu, nav, model.lastPages])
  const pageTabs = tabs.length > 0 ? <Tabs ariaLabel={t('short.tabs', { row: here })} active={tabs.find((entry) => entry.active)?.id ?? ''} linkAs={TabLink} tabs={tabs.map((entry) => ({ id: entry.id, label: named(entry.label), href: toHref(entry.href) }))} /> : undefined
  const companyFree = (href: string) => (href.startsWith(`${prefix}/`) ? href.slice(prefix.length) : href === prefix ? '/' : href)
  // A window may close itself only when it is the tab's first page (opened from a row, or by ⌘-click).
  const [closable, setClosable] = useState(false)
  const [topLines, setTopLines] = useState<HTMLElement | null>(null)
  useEffect(() => setClosable(window.history.length <= 1 || window.opener !== null), [])

  useEffect(() => {
    setChrome({ header: topBar.current, primaryNavigation: body.current?.querySelector<HTMLElement>('.h10-rail') ?? null })
  }, [])
  // Opened after the first paint (design fixtures): the overlay is drawn into <body>, which a server render lacks.
  useEffect(() => setAreaNavOpen(model.areaNavOpen ?? false), [model.areaNavOpen])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const follow = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.defaultPrevented || !onNavigate || !isPlainClick(event)) return
    event.preventDefault()
    onNavigate(href)
  }
  // B-W2b-05 (nav row target): a window page's row opens it in a new tab on a plain click too (⌘-click does as always).
  const openRow = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!event.defaultPrevented && isPlainClick(event) && isWindowPage(companyFree(href))) {
      event.preventDefault()
      window.open(href, '_blank', 'noopener')
      return
    }
    follow(event, href)
  }

  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : Monitor
  // N18: the eye — ONE name (a toggle's name never changes), pressed while the amounts are hidden. The office bar before Chat, a window's
  // bar beside the theme button (it has no person menu); on a phone it stays in the bar (F · eye · Chat · bell · letters fit).
  const moneyEye = model.moneyEye ? (
    <ToolbarButton
      className="fw-topbar-money"
      icon={money.hidden ? <EyeOff size={16} /> : <Eye size={16} />}
      label={t('topbar.money.hide')}
      description={t('topbar.money.tip')}
      active={money.hidden}
      onClick={money.toggle}
    />
  ) : null
  const bell = model.bell ? bellWords(model.bell) : null
  const notificationsHref = toHref('/home/notifications')
  const searchLabel = t('topbar.searchLabel')
  // B-W2b-05 (COL-077) → owr-b-3 W12 (the Owner's walk: the design's heads say nothing of the live connection): NOTHING while live updates
  // work (or connect); only when they are lost, ONE short honest notice — "Updates paused — reconnecting…" (its tip: the 30 s fallback
  // read). The same element in a list head, a record band (the slot's `status`) and a window's bar.
  // owr-b-86 (G528): the same notice when the BROWSER has no network, in true words — nothing can be saved until it is back (every request
  // fails at once; nothing is kept to send later).
  const notice = liveNoticeOf(model.live, model.network)
  const paused =
    notice !== null ? (
      <span className="fw-live fw-live-offline" role="status" title={t(notice === 'noNetwork' ? 'live.noNetworkTip' : 'live.offline')}>
        <span className="fw-live-dot" aria-hidden="true" />
        <span className="fw-live-word">{t(notice === 'noNetwork' ? 'live.noNetwork' : 'live.paused')}</span>
      </span>
    ) : null
  // owr-b-40 (the lead's line from S4's sweep; no own design — the design's pattern, 00 §3.3 "1 change not saved — Retry"): a page's
  // background read failed, the page kept what it showed (the record, the typing); the same slot says so quietly, with Retry.
  const stale = model.stale ? (
    <span className="fw-live fw-live-stale">
      <span className="fw-live-dot" aria-hidden="true" />
      <span className="fw-live-word" role="status" title={t('live.staleTip')}>
        {t('live.stale')}
      </span>
      {onRefresh && (
        <Button size="sm" variant="quiet" onClick={onRefresh}>
          {t('live.retry')}
        </Button>
      )}
    </span>
  ) : null
  const liveStatus =
    paused || stale ? (
      <>
        {paused}
        {stale}
      </>
    ) : undefined
  // ---- B-TH-213: a record page claims the band row (its band replaces the crumbs; the live notice stays beside it) ----
  // owr-b-21: the slot gives only the "updates paused" notice — no Print (the design draws none in any band).
  // gh-b-23 (VS10): the band row is also the page's own when it stands alone (a record band claims it there too).
  const band = useBandSlotHost(frame === 'office' && ((headArea !== null && pagesOf(headArea) > 1) || alone), { status: liveStatus })
  // gh-b-23 (VS10): the area whose own address opened none of its pages (its name from the whole manifest).
  const refusedName = model.refusedArea ? ((catalogue ?? nav).areas.find((entry) => entry.id === model.refusedArea)?.label ?? null) : null

  if (frame === 'window') {
    return (
      <PhoneTouchProvider value>
      <div className={`fw-office fw-window ${PHONE_TOUCH_CLASS} ${personToneClass(model.user.displayName)}`}>
        {/* owr-b-12 (12.5 B-1): the skip link in the reader's language (the root layout's, in the request's, is hidden while the office shows). */}
        <a href="#main-content" className="fw-skip">
          {t('a11y.skipToContent')}
        </a>
        <TooltipPortalProvider>
          {/* N1 (the Owner, 2026-12-17: the bell's pop-up "is off the page on the top side"): the bar's hints are the DS's measured ones — drawn in <body>, below the button when there is no room above, closed by a click, never opened by a tap (DS Tooltip portal mode). */}
          <header ref={topBar} className="fw-topbar fw-window-bar" role="banner">
            <Link href={toHref(area?.href ?? '/home')} className="fw-window-back" aria-label={t('window.back')} onClick={(event) => follow(event, toHref(area?.href ?? '/home'))}>
              <ArrowLeft size={15} aria-hidden />
              <span className="fw-window-back-word">{t('window.back')}</span>
            </Link>
            <h1 className="fw-window-title">{here}</h1>
            <div className="fw-topbar-scope">
              <CompanySwitcherView model={model.switcher} onSiteChange={onSiteChange} onNavigate={follow} />
            </div>
            <div className="fw-topbar-utility">
              {liveStatus}
              {moneyEye}
              <ToolbarButton icon={<ThemeIcon size={16} />} label={t(`topbar.theme.${mode}`)} onClick={cycleTheme} />
              {closable && <ToolbarButton icon={<X size={16} />} label={t('window.close')} onClick={() => window.close()} />}
            </div>
          </header>
        </TooltipPortalProvider>
        <div ref={setTopLines} className="fw-top-lines" />
        <main id="main-content" tabIndex={-1} className="fw-office-main fw-window-main">
          <TooltipPortalProvider>
            <TopLinesContext.Provider value={topLines}>{children}</TopLinesContext.Provider>
          </TooltipPortalProvider>
        </main>
      </div>
      </PhoneTouchProvider>
    )
  }

  // ---- owr-b-3 (A4, A6): the person menu. On a phone its first rows are the switcher's lines and the search (the phone top bar has
  // neither); then the profile, the local mailbox, Theme (the light / dark switch left the top bar: one row, as the portal's "Language
  // and theme"), sign out.
  const phoneRows: MenuItemDef[] = model.phoneMenu
    ? [
        ...switcherMenuItems(model.switcher, t, { onSiteChange, onFind: () => setPhoneFinder(true) }),
        { id: 'sep-switcher', separator: true },
        { id: 'search', label: t('topbar.searchPlaceholder'), icon: <Search size={15} aria-hidden />, onSelect: () => setPaletteOpen(true) },
        { id: 'sep-search', separator: true },
        // owr-b-3 (R2 B): the areas the phone bar does not hold (no More), each opening its page used last.
        ...phonePlaces.map((place) => {
          const Icon = place.icon
          return { id: `place-${place.id}`, label: place.label, icon: <Icon size={15} aria-hidden />, href: toHref(place.href) }
        }),
        ...(phonePlaces.length > 0 ? [{ id: 'sep-places', separator: true }] : []),
      ]
    : []
  // owr-b-9 (O13): Approvals and My tasks for a person whose rail holds no row for them (the designer), before the profile.
  const pageRows: MenuItemDef[] = (model.menuPages ?? []).map((page) => {
    const Icon = page.icon
    return { id: `page-${page.id}`, label: named(page.label), ...(Icon ? { icon: <Icon size={15} aria-hidden /> } : {}), href: toHref(page.href) }
  })
  const personItems: MenuItemDef[] = [
    ...phoneRows,
    ...pageRows,
    ...(pageRows.length > 0 ? [{ id: 'sep-pages', separator: true }] : []),
    { id: 'profile', label: t('topbar.profile'), description: model.user.email, icon: <UserRound size={15} aria-hidden />, href: toHref('/me') },
    // B-W2b-F58: the local test server's mailbox (its FAKE mail, readable), only where the API keeps one.
    ...(model.localMailbox ? [{ id: 'local-mailbox', label: t('topbar.localMailbox'), description: t('topbar.localMailboxHint'), icon: <Mail size={15} aria-hidden />, href: toHref('/me/mailbox') }] : []),
    ...(model.own
      ? [
          { id: 'language', label: t('topbar.language'), description: t(`topbar.languageNext.${model.own.nextLocale}`), icon: <Languages size={15} aria-hidden />, onSelect: onLanguage },
          // On Today, for a person who begins there, there is nothing to change; a page nobody begins with has no row.
          ...(model.own.here && !(model.own.here.is && model.own.here.page === TODAY)
            ? [{ id: 'start', label: model.own.here.is ? t('start.withToday') : t('start.withThis'), description: t('start.now', { page: named(model.own.starts) }), icon: <Home size={15} aria-hidden />, onSelect: onStart }]
            : []),
        ]
      : []),
    { id: 'theme', label: t('topbar.themeRow'), description: t(`topbar.theme.${mode}`), icon: <ThemeIcon size={15} aria-hidden />, onSelect: cycleTheme },
    { id: 'sep', separator: true },
    { id: 'sign-out', label: t('topbar.signOut'), icon: <LogOut size={15} aria-hidden />, onSelect: onSignOut },
  ]
  // ---- end owr-b-3

  return (
    // A finger needs 44 px: on a phone every control of the office has them, also in the windows, menus and sheets over it (they read the provider).
    <PhoneTouchProvider value>
    <OfficeChatPanelHost prefix={prefix}>
    <div className={`fw-office ${PHONE_TOUCH_CLASS} ${personToneClass(model.user.displayName)}`}>
      {/* owr-b-12 (12.5 B-1; as the portal's owb-po-lm6): the skip link in the READER's language — the root layout's is drawn by the server in
          the request's language ("Vai al contenuto" on an English page); it is hidden while the office is shown (office-shell.css). */}
      <a href="#main-content" className="fw-skip">
        {t('a11y.skipToContent')}
      </a>
      <TooltipPortalProvider>
        {/* N1 (the Owner, 2026-12-17: the bell's pop-up "is off the page on the top side"): the bar's hints are the DS's measured ones — drawn in <body>, below the button when there is no room above, closed by a click, never opened by a tap (DS Tooltip portal mode). */}
        <header ref={topBar} className="fw-topbar" role="banner">
          <Link href={toHref('/home')} className="fw-topbar-brand" aria-label={t('topbar.home')}>
            <span className="logo" aria-hidden="true">
              F
            </span>
          </Link>
          <div className="fw-topbar-scope">
            <CompanySwitcherView model={model.switcher} onSiteChange={onSiteChange} onNavigate={follow} />
          </div>
          <div className="fw-topbar-search" title={t('topbar.searchAll')}>
            <SearchTrigger
              className="fw-topbar-field"
              placeholder={t('topbar.searchPlaceholder')}
              ariaLabel={searchLabel}
              icon={<Search size={15} />}
              onOpen={() => setPaletteOpen(true)}
              adornment={
                <>
                  <Kbd>⌘</Kbd>
                  <Kbd>K</Kbd>
                </>
              }
            />
          </div>
          <div className="fw-topbar-utility">
            {moneyEye /* N18: before Chat */}
            {/* owr-b-3 (A1): Chat + its count — drawn only where S1's panel provides its context (the slot's stub: none). */}
            <OfficeChatButton />
            {bell && bellList && (
              // The bell; it opens what is new here, and the person keeps their page.
              <DetailPopover
                trigger={
                  <>
                    <Bell size={16} aria-hidden />
                    {bell.badge ? (
                      <span className="nds-tbtn-badge" aria-hidden="true">
                        {bell.badge > 99 ? '99+' : bell.badge}
                      </span>
                    ) : null}
                  </>
                }
                triggerLabel={t(bell.key, { count: bell.count })} triggerClassName="nds-tbtn fw-bell-button" panelClassName="nds-detailpop-scroll fw-bell-pop" label={t('bell.title')} hoverDelay={0}>
                {({ close }) => bellList(() => close())}
              </DetailPopover>
            )}
            {bell && !bellList && (
              <ToolbarButton
                icon={<Bell size={16} />}
                badge={bell.badge ?? undefined}
                label={t(bell.key, { count: bell.count })}
                description={t('topbar.bell.open')}
                onClick={() => (onNavigate ? onNavigate(notificationsHref) : window.location.assign(notificationsHref))}
              />
            )}
            <Menu
              className="fw-usermenu"
              align="right"
              label={
                // owr-b-3 (A3): the person = the letters avatar + the name (on a phone the letters only); person photos are OUT (D13).
                <>
                  <span className="fw-avatar" aria-hidden="true">
                    {initialsOf(model.user.displayName)}
                  </span>
                  <span className="fw-usermenu-name">{model.user.displayName}</span>
                </>
              }
              triggerProps={{ 'aria-label': t('topbar.userMenu', { name: model.user.displayName }) }}
              onNavigate={(event, item) => item.href && follow(event, item.href)}
              items={personItems}
            />
          </div>
        </header>
      </TooltipPortalProvider>

      <div ref={setTopLines} className="fw-top-lines" />

      {model.banners.map((banner) => (
        <Banner
          key={banner.id}
          tone="warning"
          className="fw-system-banner"
          title={t(`banner.testMode.title${banner.carrierSites.length === 0 ? 'EInvoicing' : banner.eInvoicingCompanies.length === 0 ? 'Carrier' : 'Both'}`)}
          action={<ToolbarButton icon={<X size={16} />} label={t('banner.testMode.hide')} tooltipAlign="end" onClick={onHideTestMode} />}
        >
          {/* B-W2b-437: what is in test mode, with the page where it is switched; never that "nothing" reaches a customer: an invitation always can. */}
          {banner.carrierSites.length > 0 && (
            <span>
              {/* Alone, the title says it already: the line names where. */}
              {banner.eInvoicingCompanies.length === 0 ? `${listOf(banner.carrierSites)}.` : t('banner.testMode.carrier', { sites: listOf(banner.carrierSites) })} {banner.links.carrier && <Link href={toHref('/warehouse/shipping')}>{t('nav.warehouse.shipping')}</Link>}
            </span>
          )}
          {banner.eInvoicingCompanies.length > 0 && (
            <span>
              {banner.carrierSites.length === 0 ? `${listOf(banner.eInvoicingCompanies)}` : t('banner.testMode.eInvoicing', { companies: listOf(banner.eInvoicingCompanies) })} {banner.links.eInvoicing && <Link href={toHref('/finance/settings')}>{t('nav.finance.settings')}</Link>}
            </span>
          )}
          {banner.mailIsReal && <span>{t('banner.testMode.mailIsReal')}</span>}
        </Banner>
      ))}

      {/* The page's own hints too, and the chat's: in the page they were cut at its edge ("…versation"), and one stayed in the air when a press moved its button. */}
      <TooltipPortalProvider>
      <div ref={body} className="fw-office-body">
        <AppRail
          /* B-W2b-F58: the two-factor row (mfa-hint.ts) carries the rail's "needs you" dot. */
          navItems={railRowsOf(menu, seconds, doorOf, count).map(({ areaId, ...row }) => ({ ...row, href: toHref(row.href), ...(areaId === MFA_HINT_ID ? { indicator: 'action' as const } : {}) }))}
          /* owr-b-9 (O13, O14): the rail lights the area the page sits in (`place`, the navigation's longest address), not the
             longest area address: Our warehouses (/warehouse/our-warehouses) is the Shipping area's, whose own address is Ready to
             ship, and Warehouse's /warehouse would win the prefix test. Outside the navigation: the page's own address, as before.
             A page whose area is not on the person's rail (the designer on Approvals) lights no row. */
          pathname={lit ? toHref(litRowOf(lit.area, lit.item, seconds)) : fullPath}
          LinkComponent={ShellLink}
          labels={ds.appRail} /* B-W2b-F41 */
        />
        <div className="fw-office-page">
          {headArea && pagesOf(headArea) > 1 ? (
            // The button that opens the area's pages says the area's name beside its sign (office-shell.css draws it).
            <div className="fw-office-subheader" style={{ '--fw-area-name': JSON.stringify(headArea.label) } as CSSProperties}>
              <WorkspaceSubheader
                chrome={chrome}
                navigationLabel={t('subnav.label', { area: headArea.label })}
                title={headArea.label}
                groups={withSmallWords(areaSubNavGroups(headArea, { path: model.path, href: (address) => toHref(navRowDoorOf(address, count)), count }), short ? named : null) /* FR-12 (R2 #20): a counted row's link opens what its number counts (Incoming › To answer); its address stays the row's */}
                onNavigate={(event, item) => openRow(event, item.href)}
                navigationOpen={areaNavOpen}
                onNavigationOpenChange={setAreaNavOpen}
                labels={ds.workspaceSubheader} /* B-W2b-F41 */
                tabs={pageTabs}
                footer={
                  <button type="button" className="fw-nav-another" onClick={() => { setAreaNavOpen(false); setPaletteOpen(true) }}>
                    <Search size={14} aria-hidden /> <span>{t('short.another')}</span> <Kbd>⌘</Kbd> <Kbd>K</Kbd>
                  </button>
                }
                header={
                  // B-TH-213: a record band claims the row (its DetailHeader is drawn into the slot); else the page's place.
                  band.claimed ? <div ref={band.ref} className="fw-band-slot fw-page-part" /> : <DetailHeader dense title={here} status={liveStatus} /* owr-b-3 W12: a list head = its title; no Live, no Print; owr-b-12: no area word */ />
                }
              />
            </div>
          ) : alone ? (
            // gh-b-23 (VS10): a page outside the person's areas keeps its title band — the same dense DetailHeader, no pages button.
            <div className="fw-office-subheader fw-office-band">
              {band.claimed ? <div ref={band.ref} className="fw-band-slot fw-page-part" /> : <DetailHeader dense title={here} status={liveStatus} />}
              {pageTabs}
            </div>
          ) : null}
          <main id="main-content" tabIndex={-1} className="fw-office-main fw-page-part">
            {refusedName && (
              // gh-b-23 (VS10): an area's own address that opened none of its pages says so here, once (not a silent landing).
              <div className="fw-office-refused">
                <Banner
                  tone="info"
                  title={t('refusedArea.title', { area: refusedName })}
                  action={
                    onDismissRefused ? (
                      <Button size="sm" variant="quiet" onClick={onDismissRefused}>
                        {t('refusedArea.dismiss')}
                      </Button>
                    ) : undefined
                  }
                >
                  {t('refusedArea.body')}
                </Banner>
              </div>
            )}
            {/* B-TH-213: the page reads the band slot */}
            <TopLinesContext.Provider value={topLines}>
              <BandSlotContext.Provider value={band.value}>{children}</BandSlotContext.Provider>
            </TopLinesContext.Provider>
          </main>
        </div>
        {/* owr-b-3: S1's ONE chat panel, after the page (the slot's stub draws nothing). */}
        <OfficeChatPanel />
      </div>
      </TooltipPortalProvider>

      <BottomBar
        /* owr-b-3 (prototype ui.js:177): Today · Orders · Baskets · Shipping — each tab its own page, no More. */
        nav={phone.bar}
        pathname={model.path}
        LinkComponent={ShellLink}
        href={toHref}
        count={count}
        labels={{ navigation: t('bottomBar.navigation'), more: t('bottomBar.more'), count: (n) => t('bottomBar.count', { count: n }), currentInside: t('bottomBar.currentInside') }}
      />

      <CommandPaletteView
        model={{ open: paletteOpen, query: model.paletteQuery ?? '', pages, tenantTag: model.tenantTag, records: model.paletteRecords ?? null, finds }}
        onClose={() => setPaletteOpen(false)}
        onOpenHref={(href, options) => (options?.newTab || isWindowPage(companyFree(href)) ? window.open(href, '_blank', 'noopener') : onNavigate?.(href))}
        onAct={onAct}
        onQuery={onPaletteQuery}
      />
      {/* owr-b-3 (A6): past 7 companies the phone's person menu offers "Find a company", as the switcher does. */}
      {model.phoneMenu && needsCompanySearch(model.switcher.companies) && (
        <CompanyFinder
          open={phoneFinder}
          companies={model.switcher.companies}
          current={model.switcher.company}
          hrefOf={(code) => companySwitchHref(code, model.switcher.path)}
          onClose={() => setPhoneFinder(false)}
          onNavigate={follow}
        />
      )}
    </div>
    </OfficeChatPanelHost>
    </PhoneTouchProvider>
  )
}
