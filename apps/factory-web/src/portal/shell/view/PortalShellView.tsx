'use client'

import { forwardRef, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type Ref } from 'react'
import Link from 'next/link'
import { useHeadLine } from '../../../lib/head-line/head-line'
import { useHeadRoom } from '../../../lib/head-room/head-room'
import { useBackPlace } from '../../../lib/record-frame/use-back'
import { portalBackOf } from '../back'
import { useRememberPlace } from '../../../lib/record-frame/place-names'
import { Bell, Camera, Eye, EyeOff, Keyboard, LogOut, MessageCircleQuestion, MessageSquare, MoreHorizontal, Palette, Search, ShieldCheck, UserRound, Users, Mail } from 'lucide-react'
import { Banner, Menu, SearchTrigger, Tabs, type MenuItemDef } from '@nexus/ui/components'
import { BottomBar, type BottomBarLinkProps } from '@nexus/ui/components/BottomBar/index'
import { RefPair } from '@nexus/ui/components/RefPair/index'
import { DetailHeader, PHONE_TOUCH_CLASS, PhoneTouchProvider, WorkspaceSubheader, type WorkspaceSubheaderProps } from '@nexus/ui/patterns'
import { PortalActionBar } from '@nexus/ui/patterns/PortalActionBar/index'
// owb-po4.2: the office's rail and sub-sidebar (the DS shell parts, used as they are).
import { AppRail, areaSubNavGroups, type AreaNav, type RailLinkProps } from '@nexus/ui/patterns/shell/index'
import '@nexus/ui/patterns/shell/app-rail.css'
import { Button, Pill, ToolbarButton, TooltipPortalProvider } from '@nexus/ui/primitives'
import { brandingAttrs, checkBranding, type BrandingTokens } from '@nexus/ui/tokens/branding'
import { densityAttrs } from '@nexus/ui/tokens/density'
import '@nexus/ui/styles/branding.css'
import { useDsWords } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { HealthPill } from '../../../lib/production/view/HealthPill'
import { StateChip } from '../../../lib/order-cells/view/StateChip' // owb-po5.1: `{ life, note }`, the nine words
// owb-po5.1: the order's picture in the band (the shared part, read by the frame's batch reader).
import type { ReadPictures } from '../../../lib/record-picture/cache'
import { RecordPicture } from '../../../lib/record-picture/view/RecordPicture'
import type { LiveState } from '../../../shell/live/bus'
import type { PortalBand } from '../frame'
import { menuCountOf, type MenuCounts, type PortalNotice } from '../model'
import { portalPlace, translatePortalNav } from '../nav/portal-nav'
import { initialsOf } from '../../../lib/initials/initials' // owr-b-3: ONE initialsOf for both doors (was defined here)
import { messagesButtonWords } from '../record/model' // pp-w1 (w1.1): the band's thread button words
import { useActiveTabInView } from './active-tab' // pp-fx7 (re-walk R2-01)
import '../portal-shell.css'
import '../../../lib/band/band-row.css' // N17: the header row of both doors
import '../../../lib/head-line/head-line.css'
import '../../../lib/people-picture/person-tone.css' // owr-b-62: the person's own colour
import { useFootAct } from '../use-foot-act'
import { useDoorMark } from '../../../lib/door-mark/DoorMark'
import { personToneClass, personToneOf } from '../../../lib/people-picture/model'
import { useMoneyHidden } from '../../../lib/money-privacy/use-money-hidden' // N18: the eye
import { keepAddresses, keepCodeRefs, keepCodes } from '../../../lib/words/keep-codes' // PR-5 E3: a code in the title never breaks at its hyphens; L1: nor in the references; FR-3: nor the foot's PEC address
import { Kbd } from '../../../lib/keys/keys'

/**
 * SCR-027 — the portal frame (B-W2b-173; design portal.frame, archetype §2.8; SCM-101): every portal page sits in it, at
 * comfortable density, branded with the company's logo and colour (the colour only where the DS's checkBranding passes).
 *  - top bar: the company's logo or name (→ Home), the partner organisation, search ("your PO number works": / focuses it),
 *    the bell (what is new for this person, in words) and the person's menu (My access, E-mail settings, Language and theme,
 *    Keyboard shortcuts, Sign out);
 *  - ONE notice under it, the most serious first (an office preview, the connection, the end of access, a read-only record);
 *  - owb-po4.2 (order workflow plan § 5 "the office's sidebar + sub-sidebar"): the rail is the office's DS `AppRail` (66 px,
 *    labels on hover or focus) — owr-s1-7 (P1, prototype `railHTML`): with NO count; the menu (an area's pages) counts what a page
 *    lists (`menuCounts`: Orders, later Prices); owr-s1-17 (cv-P1): the phone's bottom bar draws no count either; an area
 *    with two or more pages opens them from ONE button right before the band's title — the office's part, the DS
 *    `WorkspaceSubheader` NEVER `pinned` (owb-po-lm6c; Owner rule 2026-11-28 22:14: no column at any size, as nexus-commerce): its
 *    toggle at the band's start, its pages over the page from the left, under the top bar and beside the rail;
 *  - the band: ‹ back, the title, their reference first and ours second (RefPair), the lifecycle pill, at most two buttons
 *    (primary last) and ⋯ ending with "Ask a question"; record pages: link tabs below;
 *  - the page (`children`, `<main id="main-content">`), and the foot: the company's legal block (c.c. art. 2250), the privacy
 *    notice and the portal terms (new tabs), and for a supplier "Free for suppliers — no fees, no document limits";
 *  - on a phone (< 720 px): no rail; a search button in the top bar; the DS BottomBar (Home · Orders · New order · Packages · More) and the band's primary action in the
 *    PortalActionBar above it — or, an action marked `phone: 'band'`, in the band under the title (owb-po-lm6b, the design's phone
 *    band: the order's and Orders' primaries); the band's buttons keep their words.
 * Fails closed: `nav` holds only what this person may open.
 */

export interface PortalShellViewModel {
  /** The company's portal branding: its portal name, logos and colour (null: the company's name in text, DS colours). */
  brand: (BrandingTokens & { name: string }) | null
  /** Whose portal: the company (when the branding is missing). */
  companyName: string
  /** The partner organisation ("Brand Alpha S.r.l."). */
  partyName: string
  person: { displayName: string; email: string }
  /** The person's areas (labels are `portal` keys). */
  nav: AreaNav
  /** The portal address without `/p/<party>` (`/` for Home). */
  path: string
  /** `/p/<party code>`. */
  prefix: string
  /** owr-s1-7 (P1): the menu's counts (Orders: the orders the reader may see; Prices: S4's "not equal"); absent / null: none. */
  menuCounts?: MenuCounts | null
  /** The bell: unread notifications; null: not known (no number). */
  bell: { unread: number; complete: boolean } | null
  /** The one notice shown. */
  notice: PortalNotice | null
  /** What the page put in its band (null: the navigation place). */
  band: PortalBand | null
  live?: LiveState
  /** The company's legal block (c.c. art. 2250) in the page's language. */
  legal: { name: string; lines: readonly string[] }
  privacyHref: string
  termsHref: string
  /** A supplier or workshop portal: the foot says it is free (SCM-102). */
  freeForSuppliers: boolean
  /** An office preview: the menu has no E-mail settings (they are the person's own). */
  preview: boolean
  /** The person may search (portal.search). */
  canSearch: boolean
  /** owb-po5.1: the frame's batch picture reader (the band's order picture); absent: no picture read (a placeholder). */
  pictures?: ReadPictures | null
  /** owb-po5.4: the top bar's Chat — the new messages of every chat (null: not read: no number); absent: no Chat button. */
  chat?: { readonly count: number | null; readonly open: boolean; /** owb-po6.4: the band's record's new messages (null: no band chat). */ readonly here?: number | null; /** owr-s1-4: the panel's id (aria-controls). */ readonly panelId?: string } | null
  /**
   * N18 (the Owner, 2026-12-17): the eye that hides or shows every amount on the screen (lib/money-privacy), for a person who holds
   * `money.price` (eye.ts `portalMoneyEye`). Absent or false: no eye.
   */
  moneyEye?: boolean
}

/** The company's first letter for the logo tile (the design's square "S"). */
const initialOf = (name: string): string => name.trim().charAt(0).toLocaleUpperCase() || '·'

export type PortalDialog = 'search' | 'notifications' | 'email' | 'shortcuts' | 'access' | 'display' | 'chat' /* owb-po5.4 */

export interface PortalShellViewProps {
  model: PortalShellViewModel
  children?: ReactNode
  /** Client-side navigation for a plain click (the live frame's router); absent: links load the page. */
  onNavigate?: (href: string) => void
  onOpen?: (dialog: PortalDialog) => void
  onAsk?: () => void
  onSignOut?: () => void
  onDismissNotice?: (notice: PortalNotice) => void
  /** The bell, for the notifications pop-up to sit under it on a desktop. */
  bellRef?: Ref<HTMLSpanElement>
  /** owr-s1-4 (4.4): the ONE chat panel — a column of `.fw-pbody` after the page (pc/PortalChatPanel); absent: none. */
  chatPanel?: ReactNode
  /** owr-s1-4 (4.4): the band's People faces for an order's chat (web B's slot) where the page sets no People of its own. */
  chatPeople?: ReactNode
}

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/** The bar's tabs are narrow: "Money & papers" says its first word there. */
const barNavOf = (nav: AreaNav, t: (key: string) => string): AreaNav => ({ ...nav, areas: nav.areas.map((area) => (area.label === t('nav.moneyPapers') ? { ...area, label: t('nav.moneyShort') } : area)) })

/** Next's Link for the DS bottom bar. */
const BarLink = forwardRef<HTMLAnchorElement, BottomBarLinkProps>(function BarLink({ href, children, ...rest }, ref) {
  return (
    <Link ref={ref} href={href} {...rest}>
      {children}
    </Link>
  )
})

export function PortalShellView({ model, children, onNavigate, onOpen, onAsk, onSignOut, onDismissNotice, bellRef, chatPanel, chatPeople }: PortalShellViewProps) {
  useDoorMark('portal', personToneOf(model.person.displayName))
  const t = useT('portal')
  const ds = useDsWords()
  // N17 (the Owner, 2026-12-17: "not aligned, especially when you scroll"): no fold — the band keeps its height while the page scrolls
  // (it folded 48 → 32 px around 44 px buttons and jumped near the top); lib/band/band-row.css draws its one row.
  const brand = model.brand ? checkBranding(model.brand) : null
  const money = useMoneyHidden() // N18
  const nav = useMemo(() => translatePortalNav(model.nav, t), [model.nav, t])
  const place = portalPlace(nav, model.path)
  // owr-b-59 (row 2; P backWord: a page's menu label): a menu page names itself ("Orders", "Home"); a record under it gets its list's
  // label WEAKLY — never over the record's own name ("Your order 14", written first)
  const ownPath = (href: string) => href.replace(/\/+$/, '') || '/'
  const menuWord = place?.item && ownPath(place.item.href) === ownPath(model.path) ? place.item.label : place && !place.item && ownPath(place.area.href) === ownPath(model.path) ? place.area.label : null
  const listWord = place?.item ? place.item.label : null
  useRememberPlace(menuWord || listWord ? (model.path === '/' ? model.prefix : `${model.prefix}${model.path}`) : null, menuWord ?? listWord, menuWord === null)
  const area = place?.area ?? null
  const pages = area?.sections?.flatMap((section) => section.items) ?? []
  const toHref = (address: string) => (address === '/' ? model.prefix : `${model.prefix}${address}`)
  const follow = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.defaultPrevented || !onNavigate || !isPlainClick(event)) return
    event.preventDefault()
    onNavigate(href)
  }
  // ── owb-po4.2: the rail and the sub-sidebar ──
  // The rail lights the area the frame places the page in (the band and the bottom bar read the same place): a moved page lights its
  // new area (My production → Orders), a card's page its own (Waiting for you → Home), a page of no area nothing.
  const railPath = place ? toHref(place.area.href) : ''
  // owr-s1-7 (P1): the menu counts what its page lists (Orders; Prices when S4 reads it), never the task list's badges.
  const menuCount = (key: string): number | undefined => menuCountOf(model.menuCounts, key)
  // The rail's links: the frame's client navigation (a plain click asks the unsaved guard first); one component for every render.
  const followRef = useRef(follow)
  followRef.current = follow
  const RailLink = useMemo(
    () =>
      forwardRef<HTMLAnchorElement, RailLinkProps>(function RailLink({ href, children, ...rest }, ref) {
        return (
          <Link ref={ref} href={href} {...rest} onClick={(event) => followRef.current(event, href)}>
            {children}
          </Link>
        )
      }),
    [],
  )
  const band = model.band ?? {}
  // owr-b-57 (FINISH row 1, part 2): Back goes to the portal page the person came from (../back.ts); nothing before: the page's own.
  const backPlace = useBackPlace({ prefix: model.prefix, here: model.path === '/' ? model.prefix : `${model.prefix}${model.path}` })
  const back = band.back ? portalBackOf(band.back, backPlace, { prefix: model.prefix, nav, word: t('record.frame.back') }) : null
  // pp-fx7 (re-walk R2-01): a band's tab row keeps the tab you are on whole in view, as the order's body tabs (the one shared part).
  // The area's pages open under the top bar and beside the rail: the subheader measures them (as the office's does).
  const topBar = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useHeadRoom(body, '.fw-ppage', '.fw-pband', model.path)
  useHeadLine(body, '.fw-ppage', '.fw-pband', '.back', model.path)
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()
  useEffect(() => {
    setChrome({ header: topBar.current, primaryNavigation: body.current?.querySelector<HTMLElement>('.h10-rail') ?? null })
  }, [])
  const bandRef = useRef<HTMLDivElement>(null)
  useActiveTabInView(bandRef, band.tabs ? `${band.tabs.active}:${band.tabs.items.length}` : null)
  const title = band.title ?? place?.item?.label ?? area?.label ?? t('band.portal')
  const actions = (band.actions ?? []).slice(0, 2)
  // On a phone the primary moves to the action bar above the bottom bar (the band's buttons step aside), unless it stays in the band
  // (`phone: 'band'`, owb-po-lm6b: the design's phone band).
  const barred = actions.find((action) => action.variant === 'primary' && (action.phone ?? 'bar') === 'bar') ?? null
  useFootAct(barred !== null)
  // On a phone these acts are tabs of the bar below: the band draws them on a wider screen only.
  const phoneAway = actions.length > 0 && actions.every((action) => action.phone === 'none')
  const homeName = brand?.name || model.companyName
  const bell = model.bell
  const bellLabel = bell ? (bell.unread > 0 ? t(bell.complete ? 'bell.unread' : 'bell.unreadMore', { count: bell.unread }) : t('bell.none')) : t('bell.label')

  const personItems: MenuItemDef[] = [
    { id: 'who', label: model.person.displayName, description: model.person.email, icon: <UserRound size={15} aria-hidden />, disabled: true },
    { id: 'sep-1', separator: true },
    { id: 'access', label: t('menu.access'), icon: <ShieldCheck size={15} aria-hidden />, onSelect: () => onOpen?.('access') },
    ...(model.preview ? [] : [{ id: 'email', label: t('menu.email'), icon: <Mail size={15} aria-hidden />, onSelect: () => onOpen?.('email') }]),
    { id: 'display', label: t('menu.display'), icon: <Palette size={15} aria-hidden />, onSelect: () => onOpen?.('display') },
    { id: 'shortcuts', label: t('menu.shortcuts'), icon: <Keyboard size={15} aria-hidden />, onSelect: () => onOpen?.('shortcuts') },
    { id: 'sep-2', separator: true },
    { id: 'sign-out', label: t('menu.signOut'), icon: <LogOut size={15} aria-hidden />, onSelect: onSignOut },
  ]
  // pp-w1 (w1.1): the record frame's "Messages (2 new)" (the conversation not on screen); on a phone its icon alone, named.
  const threadWords = band.thread ? messagesButtonWords(band.thread.count) : null
  // owb-po6.4: a page without a dock (the order page): the band's Chat opens the panel at its record, with that chat's new messages.
  const bandChatWords = !band.thread && band.chat && model.chat ? messagesButtonWords(model.chat.here ?? 0) : null
  // owr-s1-17 (look r35): the order's band (its Chat opens the order's chat in the panel) draws its buttons on a second row.
  const twoRows = bandChatWords !== null
  // owb-po-lm6b + lm6d (look S1 rows 1, 2, 4: the design's Home, Orders and order bands have no ⋯): its "Ask a question" is left out where
  // another door opens the same conversation — the band's own Chat at the same record (the order page), or the top bar's Chat for the
  // account's (the Home and Orders, which ask about no record). The ⋯ is drawn only when it holds a row. owr-s1-14 (look r34; prototype
  // portal.js Your people: "Invite a person" alone): Your people as the Home and Orders — no ⋯.
  const asked = band.ask ?? null
  const askElsewhere = asked
    ? Boolean(bandChatWords && band.chat && band.chat.type === asked.type && band.chat.id === asked.id)
    : (place?.area.id === 'home' && !place.card) || place?.item?.id === 'orders.list' || (place?.area.id === 'people' && !place.card)
  const moreRows: readonly MenuItemDef[] = band.more ?? []
  const moreItems: MenuItemDef[] = [
    ...moreRows,
    ...(askElsewhere ? [] : [...(moreRows.length > 0 ? [{ id: 'sep-ask', separator: true } as MenuItemDef] : []), { id: 'ask', label: t('band.ask'), icon: <MessageCircleQuestion size={15} aria-hidden />, onSelect: onAsk }]),
  ]
  const showMore = moreItems.length > 0

  const liveStatus =
    model.live === 'offline' ? (
      <span className="fw-plive" role="status">
        {t('live.offline')}
      </span>
    ) : undefined

  // owb-po5.1: the order's picture before the title — a button with the camera when the person may change it, else the picture.
  const picture = band.picture ?? null
  const pictureFace = picture ? <RecordPicture source={picture.source ?? 'customerOrder'} recordId={picture.recordId} number={picture.number} size="cell" read={model.pictures ?? null} {...(picture.count ? { styleCount: picture.count } : {})} /> : null
  const bandPicture = picture ? (
    picture.onOpen ? (
      <button type="button" className="fw-pband-pic" aria-label={t('band.pictureChange')} onClick={picture.onOpen}>
        {pictureFace}
        <span className="fw-pband-pic-cam" aria-hidden="true">
          <Camera size={12} />
        </span>
      </button>
    ) : (
      <span className="fw-pband-pic">{pictureFace}</span>
    )
  ) : undefined
  // owr-s3-8b: a page's own face (PortalBand.face) — its badge where the order's picture would stand, its meta and lead first in theirs
  const face = band.face ?? null
  // owr-s1-10 (item 10; S4's look K7): on a phone the band's right side holds ONLY its ⋯ — no page lead, Chat, People or button that stays
  // (a barred primary steps aside to the action bar) — so the ⋯ stands on the title's line, never on a line of its own (portal-shell.css).
  const moreOnly = showMore && !face?.lead && !bandChatWords && !(band.thread && threadWords) && !band.people && !(band.chat && chatPeople) && (actions.length === 0 || barred !== null)
  const bandHeader = (
    <DetailHeader
      dense
      backAsChild={Boolean(back)}
      backLabel={
        back ? (
          <Link href={back.href} onClick={(event) => follow(event, back.href)}>
            {back.label}
          </Link>
        ) : undefined
      }
      badge={bandPicture ?? face?.badge ?? undefined}
      title={keepCodes(title, { hover: true })}
      meta={
        face?.meta || band.refs || band.status || band.chips ? (
          <span className="fw-pband-meta">
            {face?.meta ?? null}
            {band.refs ? <RefPair theirs={band.refs.theirs ?? null} ours={band.refs.ours ?? null} size="sm" labels={ds.refPair} className={keepCodeRefs(band.refs)} /> : null}
            {band.status ? band.status.life ? <StateChip life={band.status.life} note={band.status.note ?? null} stage={band.status.stage ?? null} /> : <Pill tone={band.status.tone}>{band.status.label}</Pill> : null}
            {/* pp-w1 (w1.2) + owb-po-lm3: after the status, Late only (the design's band). */}
            {band.chips?.health ? <HealthPill face="customer" computed={band.chips.health.computed} raised={band.chips.health.raised ?? null} /> : null}
          </span>
        ) : undefined
      }
      status={liveStatus}
      actions={
        // owb-po-lm5 (design `orderBand('portal')`): the right side in the design's order — Chat · People · the ONE primary (its icon
        // before its words); the ⋯ keeps the page's other acts at the end. owb-po-lm6b: a button's size is the band's (`size`, sm unless
        // the design draws it big). Nothing to draw: no right side.
        face?.lead || bandChatWords || (band.thread && threadWords) || band.people || actions.length > 0 || showMore ? (
        <span className={moreOnly ? 'fw-pband-actions is-more-only' : 'fw-pband-actions'}>
          {face?.lead ?? null}
          {/* owr-s1-10 (look r11; prototype chat.js:36 `chatBtn` = a plain `.btn`, base.css:131 — white, the line, the text colour): the band's
              Chat is a plain button, also while the panel is open (the top bar's Chat is the one that fills). */}
          {bandChatWords ? (
            <Button size="sm" variant="secondary" className="fw-pband-thread" aria-label={bandChatWords.label ? t(bandChatWords.label.key, { count: bandChatWords.label.count }) : t(bandChatWords.key)} aria-pressed={model.chat?.open ?? false} onClick={() => onOpen?.('chat')}>
              <MessageSquare size={14} aria-hidden /> <span className="fw-pband-thread-words">{t(bandChatWords.key, bandChatWords.count === undefined ? undefined : { count: bandChatWords.count })}</span>
            </Button>
          ) : null}
          {/* owr-s1-14 (look r11 r23; prototype base.css:131 `.btn`): the record frame's Messages and the band's People are plain buttons too. */}
          {band.thread && threadWords ? (
            <Button size="sm" variant="secondary" className="fw-pband-thread" aria-controls="messages" aria-keyshortcuts="Meta+J Control+J" aria-label={threadWords.label ? t(threadWords.label.key, { count: threadWords.label.count }) : t(threadWords.key)} onClick={band.thread.onClick}>
              <MessageSquare size={14} aria-hidden /> <span className="fw-pband-thread-words">{t(threadWords.key, threadWords.count === undefined ? undefined : { count: threadWords.count })}</span>
            </Button>
          ) : null}
          {!band.people && band.chat && chatPeople ? chatPeople /* owr-s1-4: web B's faces at the band's order chat */ : null}
          {band.people ? (
            <Button size="sm" variant="secondary" className="fw-pband-people" aria-label={`${t('band.peopleLabel')}: ${t('band.people', { count: band.people.count })}`} onClick={band.people.onOpen}>
              <Users size={14} aria-hidden /> <span className="fw-pband-thread-words">{t('band.people', { count: band.people.count })}</span>
            </Button>
          ) : null}
          <span className={barred ? 'fw-pband-buttons is-barred' : phoneAway ? 'fw-pband-buttons is-phone-away' : 'fw-pband-buttons'}>
            {actions.map((action) =>
              action.href ? (
                <Button key={action.id} asChild className={band.onePhone && action.phone === 'none' ? 'fw-pband-away' : undefined} size={action.size ?? 'sm'} variant={action.variant ?? 'secondary'} heldReason={action.heldReason ?? null}>
                  <Link href={action.href} onClick={(event) => follow(event, action.href!)}>
                    {action.icon}
                    {action.label}
                  </Link>
                </Button>
              ) : (
                <Button key={action.id} className={band.onePhone && action.phone === 'none' ? 'fw-pband-away' : undefined} size={action.size ?? 'sm'} variant={action.variant ?? 'secondary'} onClick={action.onClick} heldReason={action.heldReason ?? null}>
                  {action.icon}
                  {action.label}
                </Button>
              ),
            )}
          </span>
          {showMore ? <Menu className="fw-pmore" align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ 'aria-label': t('band.more') }} items={moreItems} /> : null}
        </span>
        ) : undefined
      }
    />
  )
  // pp-fx6 (re-walk W-15): a tab row longer than its room scrolls with the DS arrows, as the order's body tabs (no tab left at the edge).
  const bandTabs = band.tabs ? <Tabs className="fw-ptabs" ariaLabel={band.tabs.label} tabs={band.tabs.items} active={band.tabs.active} overflow="scroll" /> : null

  return (
    // As in the office: 44 px for a finger on a phone, also in what lies over the page.
    <PhoneTouchProvider value>
    <div className={`fw-portal ${PHONE_TOUCH_CLASS} ${personToneClass(model.person.displayName)}`} {...densityAttrs('comfortable')} {...(brand ? brandingAttrs(brand) : {})}>
      {/* owb-po-lm6: the skip link in the READER's language (the root layout's is drawn by the server in the request's language, which
          a portal reader's own language overrides only in the browser: it is hidden while the portal is shown, portal-shell.css). */}
      <a href="#main-content" className="fw-skip">
        {t('a11y.skip')}
      </a>
      <TooltipPortalProvider>
        {/* N1 (the Owner, 2026-12-17: the bell's pop-up "is off the page on the top side"): the bar's hints are the DS's measured ones — drawn in <body>, below the button when there is no room above, closed by a click, never opened by a tap (DS Tooltip portal mode). */}
        <header ref={topBar} className="fw-ptop" role="banner">
          {/* owb-po-lm5 (design `portalShell()`): a square logo tile with the company's first letter, the company's name, a thin line,
              the customer's name (the company's own logo, when it has one, stands for tile and name). */}
          {/* owr-s1-17 (look r1; prototype v2.css:827-829 `.ptop .plogo{flex:1 1 0}` · `.psearch{flex:0 1 560px}` · `.right{flex:1 1 0}`): the
              logo, the line and the customer are ONE left part as wide as the right part, so the search stands in the middle of the bar. */}
          <div className="fw-ptop-left">
            <Link href={model.prefix} className="fw-ptop-brand" aria-label={t('top.home', { name: homeName })} onClick={(event) => follow(event, model.prefix)}>
              {brand?.logoUrl ? (
                <>
                  <img className={`fw-ptop-logo${brand.logoDarkUrl && brand.logoDarkUrl !== brand.logoUrl ? ' for-light' : ''}`} src={brand.logoUrl} alt="" />
                  {brand.logoDarkUrl && brand.logoDarkUrl !== brand.logoUrl ? <img className="fw-ptop-logo for-dark" src={brand.logoDarkUrl} alt="" /> : null}
                </>
              ) : (
                <>
                  <span className="fw-ptop-mark" aria-hidden="true">
                    {initialOf(model.companyName)}
                  </span>
                  <span className="fw-ptop-name" title={model.companyName}>{model.companyName}</span>
                </>
              )}
            </Link>
            <span className="fw-ptop-sep" aria-hidden="true" />
            <span className="fw-ptop-party" title={model.partyName}>
              {model.partyName}
            </span>
          </div>
          {model.canSearch ? (
            <div className="fw-ptop-search" title={t('search.all')}>
              <SearchTrigger
                className="fw-ptop-field"
                placeholder={t('search.placeholder')}
                ariaLabel={t('search.label')}
                icon={<Search size={16} />}
                onOpen={() => onOpen?.('search')}
                adornment={<Kbd>/</Kbd>}
              />
            </div>
          ) : null}
          <div className="fw-ptop-utility">
            {/* A phone has no room for the field: its button opens the same search. */}
            {model.canSearch ? <ToolbarButton size="lg" className="fw-ptop-find" icon={<Search size={18} />} label={t('search.label')} onClick={() => onOpen?.('search')} /> : null}
            {/* N18: the eye before Chat — ONE name (a toggle's name never changes), pressed while the amounts are hidden (a phone keeps it in the bar). */}
            {model.moneyEye ? (
              <ToolbarButton
                size="lg"
                className="fw-ptop-money"
                icon={money.hidden ? <EyeOff size={18} /> : <Eye size={18} />}
                label={t('top.money.hide')}
                description={t('top.money.tip')}
                active={money.hidden}
                onClick={money.toggle}
              />
            ) : null}
            {/* owb-po-lm5 (design `chatTopBtn('portal')`): Chat WITH its word and a red count badge (on a phone: the icon and the badge). */}
            {model.chat ? (
              <Button size="sm" variant="secondary" className="fw-ptop-chat" aria-label={model.chat.count ? t('chat.labelNew', { count: model.chat.count }) : t('chat.title')} aria-pressed={model.chat.open} {...(model.chat.panelId ? { 'aria-controls': model.chat.panelId } : {})} title={t('chat.open')} onClick={() => onOpen?.('chat')}>
                <MessageSquare size={16} aria-hidden />
                <span className="fw-ptop-chat-words">{t('chat.title')}</span>
                {model.chat.count ? (
                  <span className="fw-ptop-badge" aria-hidden="true">
                    {model.chat.count > 99 ? '99+' : model.chat.count}
                  </span>
                ) : null}
              </Button>
            ) : null}
            <span ref={bellRef} className="fw-ptop-bell">
              {/* How many are not read, in the kit's blue count as in the office (the red one is Chat's); gone when all are read. */}
              <ToolbarButton size="lg" icon={<Bell size={18} />} badge={bell && bell.unread > 0 ? bell.unread : undefined} label={bellLabel} description={t('bell.open')} onClick={() => onOpen?.('notifications')} />
            </span>
            <Menu
              className="fw-pmenu"
              align="right"
              label={
                // owb-po-lm5 (design: the person button = the letters avatar + the name; person photos are OUT — letters are the design).
                <>
                  <span className="fw-pavatar" aria-hidden="true">
                    {initialsOf(model.person.displayName)}
                  </span>
                  <span className="fw-pmenu-name" title={model.person.displayName}>{model.person.displayName}</span>
                </>
              }
              triggerProps={{ 'aria-label': t('menu.label', { name: model.person.displayName }) }}
              items={personItems}
            />
          </div>
        </header>
      </TooltipPortalProvider>

      {model.notice ? (
        <Banner
          tone={model.notice.tone}
          className="fw-pnotice"
          title={t(`${model.notice.key}.title`, model.notice.params)}
          action={
            model.notice.value !== undefined && onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={() => onDismissNotice(model.notice!)}>
                {t('notice.dismiss')}
              </Button>
            ) : undefined
          }
        >
          {t(`${model.notice.key}.body`, model.notice.params)}
        </Banner>
      ) : null}

      {/* The page's own hints too: in the page they were cut at its edge. */}
      <TooltipPortalProvider>
      <div ref={body} className="fw-pbody">
        <AppRail
          /* owr-s1-7 (P1, prototype `railHTML`): the portal's rail carries no count. */
          navItems={nav.areas.map((entry) => ({ label: entry.label, href: toHref(entry.href), Icon: entry.icon }))}
          pathname={railPath}
          LinkComponent={RailLink}
          labels={ds.appRail}
        />
        <div className="fw-ppage">
          {/* owb-po-lm6c (one part, both doors — the office's owb-of-lm23): an area of two or more pages draws the DS WorkspaceSubheader,
              never pinned — its ONE button right before the band's title opens the pages; no column at any size. */}
          {/* owr-s1-17 (look r35, r11, r12; prototype ui.js:164-168 `bandHTML` + rec.js:77 `orderBand`, v2.css:951-952 "the title of a page is
              never cut: … its buttons go to a second row"): an order's band — the one that opens its chat — is TWO rows: the title row
              (‹ Orders · picture · title · chip) and under it "Chat · n new" · the people · the ONE filled act; every other band keeps one row. */}
          <div ref={bandRef} className={['fw-pband', twoRows ? 'is-two-rows' : '', model.band?.onePhone ? 'is-one-phone' : ''].filter(Boolean).join(' ')}>
            {area && pages.length >= 2 ? (
              <WorkspaceSubheader
                chrome={chrome}
                navigationLabel={t('band.pagesOf', { area: area.label })}
                title={area.label}
                groups={areaSubNavGroups(area, { path: model.path, href: toHref, count: menuCount })}
                onNavigate={(event, item) => follow(event, item.href)}
                labels={ds.workspaceSubheader}
                header={bandHeader}
                tabs={bandTabs}
              />
            ) : (
              <>
                {bandHeader}
                {bandTabs}
              </>
            )}
          </div>
          <main id="main-content" tabIndex={-1} className="fw-pmain fw-page-part">
            {children}
          </main>
          {/* The legal foot (kept on purpose: law). owb-po-lm5 (S1-webC's ask): the company block on ONE line with "·", the two links at its
              end; on a phone it wraps. */}
          <footer className="fw-pfoot">
            <p className="fw-pfoot-line">
              <span className="fw-pfoot-name">{model.legal.name}</span>
              {model.legal.lines.map((line) => (
                <span key={line} className="fw-pfoot-part">
                  {keepAddresses(line) /* FR-3 (R1 #4): the PEC address stays in one piece, never broken at its hyphens */}
                </span>
              ))}
              <span className="fw-pfoot-links" role="navigation" aria-label={t('foot.label')}>
                <a href={model.privacyHref} target="_blank" rel="noopener">
                  {t('foot.privacy')}
                </a>
                <a href={model.termsHref} target="_blank" rel="noopener">
                  {t('foot.terms')}
                </a>
              </span>
            </p>
            {model.freeForSuppliers ? <p className="fw-pfoot-free">{t('foot.free')}</p> : null}
          </footer>
        </div>
        {chatPanel /* owr-s1-4 (4.4): the ONE chat panel, a column after the page (beside it from 1,240 px; over it below; full on a phone) */}
      </div>
      </TooltipPortalProvider>

      {barred ? (
        <PortalActionBar
          action={{ label: barred.label, ...(barred.href ? { href: barred.href } : {}), ...(barred.onClick ? { onClick: barred.onClick } : {}), heldReason: barred.heldReason ?? null }}
          labels={ds.portalActionBar}
        />
      ) : null}
      <BottomBar
        /* Four tabs and More, a sheet with every other place (nav/portal-nav.ts: the `phone` marks). */
        nav={barNavOf(nav, t)}
        /* owb-po4.1: a card's page (Waiting for you) lights its area's slot. */
        pathname={place?.card ? place.area.href : model.path}
        LinkComponent={BarLink}
        href={toHref}
        /* owr-s1-17 (look cv-P1; prototype ui.js:172 `bottomBar('portal', …)`: four tabs, no count): no task count on a tab. owr-s1-19: so
           no count's words either (the DS label is optional and never said without a count). */
        labels={{ navigation: t('bottomBar.navigation'), more: t('bottomBar.more'), currentInside: t('bottomBar.currentInside') }}
      />
    </div>
    </PhoneTouchProvider>
  )
}
