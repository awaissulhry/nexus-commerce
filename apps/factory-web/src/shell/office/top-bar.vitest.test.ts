import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Locale } from '../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { initialsOf } from '../../lib/initials/initials'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { switcherMenuItems } from '../switcher/view/CompanySwitcherView'
import { OfficeChatPanel, OfficeChatPanelHost } from './chat/OfficeChatPanel'
import { designScreen } from './fixtures'
import { OfficeShellView } from './view/OfficeShellView'
// owr-b-9 (O13): the designer's rail, her places and her person-menu rows.
import type { OfficeShellViewModel } from './view/OfficeShellView'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { permissionCheck } from '../../lib/session/session'
import { officeNavFor, officePlacesFor, personMenuPages } from '../nav/office-nav'

/**
 * owr-b-3 step 3.2 — the office top bar (plan § 1 group 2 "Office top bar"; R2 A1–A6; prototype ui.js `officeShell`, chat.js
 * `chatTopBtn`, v2.css .otop / .chatbtn / :1340):
 *   A1 Chat with its word and a red count (S1's count slot `useChatCount`, S1's panel through its slot) — no Chat without a panel;
 *   A2 a plain bell (no number; its name keeps the count in words);
 *   A3 the person = the letters avatar + the name (ONE `initialsOf`, both doors);
 *   A4 the theme left the top bar: a "Theme" row in the person menu (a window page keeps its button: it has no person menu);
 *   A5 the design's search words;
 *   A6 the phone top bar: F · Chat · bell · letters; the switcher and the search are the person menu's first rows.
 */

const count = vi.hoisted(() => ({ value: null as number | null }))
vi.mock('./chat/use-chat-count', () => ({ useChatCount: () => count.value }))

const PANEL: ChatPanel = { open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'office-chat-panel' }
const model = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model
function draw(id: string, options: { locale?: Locale; panel?: ChatPanel } = {}): string {
  const locale = options.locale ?? 'en'
  let node: ReactNode = createElement(OfficeShellView, { model: model(id) })
  if (options.panel) node = createElement(ChatPanelContext.Provider, { value: options.panel }, node)
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, node))
}
const topBar = (html: string) => html.slice(html.indexOf('<header'), html.indexOf('</header>'))
const view = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./office-shell.css', import.meta.url), 'utf8')
const phoneCss = css.slice(css.indexOf('@media (max-width: 719px)'))

describe('A1 — Chat in the top bar, with its word and a red count (S1\'s slots)', () => {
  it('no panel (the slot\'s stub provides no context): no Chat — a button that opens nothing would be dead', () => {
    count.value = null
    expect(topBar(draw('owner'))).not.toContain('fw-topbar-chat')
    expect(renderToStaticMarkup(createElement(OfficeChatPanel))).toBe('')
    expect(renderToStaticMarkup(createElement(OfficeChatPanelHost, { prefix: '/w/DEMO', children: createElement('p', null, 'the office') }))).toBe('<p>the office</p>')
  })

  it('with S1\'s panel: Chat first in the utility row, its word, pressed while open, naming the panel; no count read yet = no number', () => {
    count.value = null
    const bar = topBar(draw('owner', { panel: PANEL }))
    expect(bar).toMatch(/<button[^>]*class="[^"]*fw-topbar-chat[^"]*"/)
    expect(bar).toContain('<span class="fw-topbar-chat-words">Chat</span>')
    expect(bar).toContain('aria-pressed="false"')
    expect(bar).toContain('aria-controls="office-chat-panel"')
    expect(bar).not.toContain('fw-topbar-badge')
    expect(bar.indexOf('fw-topbar-chat')).toBeLessThan(bar.indexOf('fw-usermenu'))
    expect(topBar(draw('owner', { panel: { ...PANEL, isOpen: true } }))).toContain('aria-pressed="true"')
  })

  it('the red count on Chat (99+ above 99), its name says it in words; English and Italian', () => {
    count.value = 3
    const bar = topBar(draw('owner', { panel: PANEL }))
    expect(bar).toContain('<span class="fw-topbar-badge" aria-hidden="true">3</span>')
    expect(bar).toContain('aria-label="Chat, 3 new messages"')
    count.value = 140
    expect(topBar(draw('owner', { panel: PANEL }))).toContain('<span class="fw-topbar-badge" aria-hidden="true">99+</span>')
    count.value = 0
    expect(topBar(draw('owner', { panel: PANEL }))).not.toContain('fw-topbar-badge')
    count.value = null
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale].shell!
      for (const key of ['topbar.chat.label', 'topbar.chat.labelNew_one', 'topbar.chat.labelNew_other', 'topbar.chat.open', 'topbar.themeRow']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
    expect(css).toMatch(/\.fw-topbar-badge \{[^}]*background: var\(--nds-danger-strong\);/)
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('the shell mounts S1\'s panel host around the office and the panel right after the page', () => {
    expect(view).toContain('<OfficeChatPanelHost prefix={prefix}>')
    expect(view.indexOf('<OfficeChatPanel />')).toBeGreaterThan(view.indexOf('<main id="main-content"'))
    expect(view.indexOf('<OfficeChatPanel />')).toBeLessThan(view.indexOf('<BottomBar'))
    // owr-s1-4 (moved pin): the slot now mounts S1's panel (areas/_shared/chat-panel); without a session it still provides nothing.
    const slot = readFileSync(new URL('./chat/OfficeChatPanel.tsx', import.meta.url), 'utf8')
    expect(slot).toContain("export { OfficeChatPanel, OfficeChatPanelHost } from '../../../areas/_shared/chat-panel/OfficeChatPanel'")
    const panel = readFileSync(new URL('../../areas/_shared/chat-panel/OfficeChatPanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('if (!session) return <>{children}</>')
  })
})

describe('A2 — the bell with its number (the Owner, 2026-12-23)', () => {
  it('how many are not read, 99+ above 99, nothing when all are read or it is not known; read aloud in words; it still opens Today › Notifications', () => {
    expect(topBar(draw('bell'))).toMatch(/nds-tbtn-badge"[^>]*>4</)
    expect(topBar(draw('bell-many'))).toMatch(/nds-tbtn-badge"[^>]*>99\+</)
    for (const id of ['bell-none', 'bell-unknown']) expect(topBar(draw(id)), id).not.toContain('nds-tbtn-badge')
    expect(topBar(draw('bell'))).toContain('4 unread messages')
    expect(view).toContain("const notificationsHref = toHref('/home/notifications')")
  })
})

describe('N1 (the Owner, 2026-12-17) — the top bar\'s hints never leave the page at the top', () => {
  it('both office bars (the main bar and a window page\'s) draw their hints through the DS portal mode: measured, below when there is no room above', () => {
    // The DS inline hint sits 8 px ABOVE its button and never flips: at the top edge it was cut off (the bell, Theme, Close).
    for (const id of ['bell', 'owner']) expect(topBar(draw(id)), id).not.toContain('role="tooltip"')
    expect(view.match(/<TooltipPortalProvider>\s*\{\/\* N1[^]*?\*\/\}\s*<header ref=\{topBar\} className="fw-topbar/g)).toHaveLength(2)
    expect(topBar(draw('bell'))).toContain('4 unread messages')
  })
  it('the page\'s own hints too, and the chat\'s, in both office bars and in the portal: in the page they were cut at its edge', () => {
    expect(view).toMatch(/<TooltipPortalProvider>\s*<div ref=\{body\} className="fw-office-body">/)
    expect(view).toMatch(/<OfficeChatPanel \/>\s*<\/div>\s*<\/TooltipPortalProvider>/)
    expect(view).toMatch(/<TooltipPortalProvider>\s*<TopLinesContext\.Provider value=\{topLines\}>\{children\}/)
    expect(readFileSync(new URL('../../portal/shell/view/PortalShellView.tsx', import.meta.url), 'utf8')).toMatch(/<TooltipPortalProvider>\s*<div ref=\{body\} className="fw-pbody">/)
  })
})

describe('A3 — the letters avatar + the name, from ONE initialsOf (both doors)', () => {
  it('the person button: the letters, then the name (no person icon in the trigger)', () => {
    const html = topBar(draw('owner'))
    const name = model('owner').user.displayName
    expect(html).toContain(`<span class="fw-avatar" aria-hidden="true">${initialsOf(name)}</span><span class="fw-usermenu-name">`)
    expect(view).not.toMatch(/<UserRound size=\{15\} aria-hidden \/>\s*<span className="fw-usermenu-name">/)
  })

  it('one function: the portal and the office import it from lib/initials; nobody defines a second one for a top bar', () => {
    expect(initialsOf('Bianca Brand')).toBe('BB')
    expect(initialsOf('  dario  ')).toBe('D')
    expect(initialsOf('Anna Maria Demo')).toBe('AM')
    expect(initialsOf('   ')).toBe('·')
    const portal = readFileSync(new URL('../../portal/shell/view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(portal).toContain("import { initialsOf } from '../../../lib/initials/initials'")
    expect(portal).not.toMatch(/const initialsOf = /)
    expect(view).toContain("import { initialsOf } from '../../../lib/initials/initials'")
  })
})

describe('A4 — the theme left the top bar: a "Theme" row in the person menu', () => {
  const themeWords = (locale: Locale) => ['light', 'dark', 'system'].map((mode) => CATALOGUE[locale].shell![`topbar.theme.${mode}`] as string)
  it('no theme button in the office top bar; the person menu holds ONE Theme row (the window page keeps its button)', () => {
    const bar = topBar(draw('owner'))
    for (const words of themeWords('en')) expect(bar, words).not.toContain(words.replace(/'/g, '&#x27;'))
    expect(view).toContain("{ id: 'theme', label: t('topbar.themeRow'), description: t(`topbar.theme.${mode}`), icon: <ThemeIcon size={15} aria-hidden />, onSelect: cycleTheme }")
    expect(view.match(/<ToolbarButton icon=\{<ThemeIcon/g)).toHaveLength(1) // the window bar's
    const windowBar = topBar(draw('window'))
    expect(themeWords('en').some((words) => windowBar.includes(words.replace(/'/g, '&#x27;')))).toBe(true)
  })
})

describe('A5 — the design\'s search words', () => {
  it('"Find orders, customers…" (it: "Cerca ordini, clienti…"), drawn in the field', () => {
    expect(CATALOGUE.en.shell!['topbar.searchPlaceholder']).toBe('Find orders, customers…')
    expect(CATALOGUE.it.shell!['topbar.searchPlaceholder']).toBe('Cerca ordini, clienti…')
    expect(topBar(draw('owner'))).toContain('Find orders, customers…')
    expect(topBar(draw('owner', { locale: 'it' }))).toContain('Cerca ordini, clienti…')
  })
})

describe('A6 — the phone top bar: F · Chat · bell · letters; the switcher and the search in the person menu', () => {
  it('under 720 px the switcher and the search leave the bar (no search icon either); Chat keeps its icon and count, the person its letters', () => {
    expect(phoneCss).toMatch(/\.fw-office:not\(\.fw-window\) \.fw-topbar-scope,\s*\.fw-topbar-search \{\s*display: none;/)
    expect(phoneCss).toMatch(/\.fw-usermenu-name,\s*\.fw-topbar-chat-words \{\s*display: none;/)
    // owr-b-35 (S1 L2): the top-bar Chat at the design's size — 12 px sides, 8 px corners, 13 px words (v2.css:487)
    const chatRule = css.slice(css.indexOf('.fw-topbar .fw-topbar-chat {'), css.indexOf('\n}', css.indexOf('.fw-topbar .fw-topbar-chat {')))
    for (const part of ['padding: 0 var(--nds-space-12);', 'border-radius: var(--nds-radius-lg);', 'font-size: var(--nds-font-size-base);']) expect(chatRule, part).toContain(part)
    // owr-b-38 (S1 look r2, refresh 29): the design's 8 px gap (base.css:81 `.otop .tbtn{gap:8px}` over v2.css:487's 6) → 80 × 36
    expect(chatRule).toContain('gap: var(--nds-space-8);')
    expect(chatRule).not.toContain('gap: var(--nds-space-6);')
    expect(phoneCss).not.toMatch(/\.fw-avatar \{\s*display: none/)
    expect(view).not.toContain('fw-topbar-search-compact')
    expect(css).not.toContain('fw-topbar-search-compact')
  })

  it('on a phone the person menu starts with the switcher\'s lines, then the search; on a desktop it does not', () => {
    const rows = view.slice(view.indexOf('const phoneRows: MenuItemDef[] = model.phoneMenu'), view.indexOf('const personItems'))
    expect(rows).toContain('...switcherMenuItems(model.switcher, t, { onSiteChange, onFind: () => setPhoneFinder(true) })')
    expect(rows).toContain("{ id: 'search', label: t('topbar.searchPlaceholder'), icon: <Search size={15} aria-hidden />, onSelect: () => setPaletteOpen(true) }")
    const items = view.slice(view.indexOf('const personItems: MenuItemDef[] = ['), view.indexOf('// ---- end owr-b-3', view.indexOf('const personItems')))
    expect(items.indexOf('...phoneRows')).toBeLessThan(items.indexOf("id: 'profile'"))
    const shell = readFileSync(new URL('./OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("window.matchMedia('(max-width: 719px)')")
    expect(shell).toContain('phoneMenu, // owr-b-3')
  })

  it('the switcher\'s lines are ONE builder (the top bar\'s switcher and the phone menu): companies as links, then the sites', () => {
    const t = createTranslator('en', CATALOGUE.en.shell ?? {})
    const switcher = model('owner').switcher
    const lines = switcherMenuItems(switcher, t, { onFind: () => undefined })
    expect(lines[0]).toMatchObject({ id: 'heading-companies', heading: true })
    expect(lines.filter((line) => line.id.startsWith('company:') && line.href)).toHaveLength(switcher.companies.length > 7 ? 1 : switcher.companies.length)
    if (switcher.sites.length > 1) expect(lines.map((line) => line.id)).toEqual(expect.arrayContaining(['heading-sites', 'site:all', ...switcher.sites.map((site) => `site:${site.id}`)]))
    const one = switcherMenuItems({ ...switcher, sites: switcher.sites.slice(0, 1) }, t, { onFind: () => undefined })
    expect(one.some((line) => line.id === 'heading-sites')).toBe(false)
    expect(readFileSync(new URL('../switcher/view/CompanySwitcherView.tsx', import.meta.url), 'utf8')).toContain('const items = switcherMenuItems(model, t, { onSiteChange, onFind: () => setFinder(true) })')
  })
})

describe('N18 (the Owner, 2026-12-17) — the eye that hides every amount: before Chat; a window page\'s beside the theme; the phone keeps it', () => {
  it('the main bar: the eye, then Chat, then the person (the bell between); one button, its name says what a press does', () => {
    const bar = topBar(draw('owner', { panel: PANEL }))
    expect(bar).toMatch(/<button type="button" aria-label="Hide amounts" aria-pressed="false" class="nds-tbtn fw-topbar-money">/)
    expect(bar.match(/fw-topbar-money/g)).toHaveLength(1)
    expect(bar.indexOf('fw-topbar-money')).toBeLessThan(bar.indexOf('fw-topbar-chat'))
    expect(bar.indexOf('fw-topbar-chat')).toBeLessThan(bar.indexOf('fw-usermenu'))
    expect(view).toContain('{moneyEye /* N18: before Chat */}')
    expect(view.indexOf('{moneyEye /* N18: before Chat */}')).toBeLessThan(view.indexOf('<OfficeChatButton />'))
  })

  it('no money grain: no eye (the live shell sets moneyEye from the session)', () => {
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(OfficeShellView, { model: { ...model('owner'), moneyEye: false } })))
    expect(topBar(html)).not.toContain('fw-topbar-money')
  })

  it('a window page: the eye after the live notice, beside the theme button (it has no person menu)', () => {
    const bar = topBar(draw('window'))
    expect(bar).toContain('fw-topbar-money')
    expect(bar.indexOf('fw-topbar-money')).toBeLessThan(bar.indexOf('Press for'))
    expect(view.indexOf('{moneyEye}')).toBeGreaterThan(view.indexOf('{liveStatus}'))
  })

  it('the phone keeps it in the bar (F · eye · Chat · bell · letters fits 390); pressed draws as the chips\' pressed state, by tokens', () => {
    expect(phoneCss).not.toContain('fw-topbar-money')
    expect(css).toMatch(/\.fw-topbar \.nds-tbtn\[aria-pressed='true'\] \{\s*background: var\(--nds-chrome-chip-active-bg\);\s*color: var\(--nds-chrome-chip-active-fg\);/)
  })
})

describe('owr-b-3 W12 — a LIST head is its title (no Live, no Print, no Chat, no ⋯); "Updates paused" only while updates are lost', () => {
  const head = (html: string) => html.slice(html.indexOf('<div class="nds-workspace-subheader">'), html.indexOf('<main id="main-content"'))
  it('the Orders list while live: "Orders" and nothing else in its head (prototype: the title only)', () => {
    const band = head(draw('live'))
    expect(band).toContain('Orders')
    for (const part of ['fw-live', 'fw-band-print', 'Print', 'Chat', 'aria-haspopup="menu"']) expect(band, part).not.toContain(part)
    // owr-b-21 (pin moved; the Owner, 2026-11-30): no Print anywhere in the band row — the slot gives only the "updates paused" notice.
    // gh-b-23 (VS10, pin moved): the band row is the person's area band, or the page's own title band when it stands alone.
    expect(view).toContain("useBandSlotHost(frame === 'office' && ((headArea !== null && pagesOf(headArea) > 1) || alone), { status: liveStatus })")
    expect(view).not.toContain('printHref')
    // owr-b-12 (12.5 B-1, pin moved): no area word beside the title (prototype ui.js:167 bandHTML: the `<h1>` alone).
    expect(view).toContain('<DetailHeader dense title={here} status={liveStatus} /* owr-b-3 W12')
    expect(band).not.toContain('nds-detailhdr-meta')
  })

  it('updates lost: ONE short honest notice (en + it), in the head and in a window\'s bar; nothing while live or connecting', () => {
    expect(head(draw('live-offline'))).toContain('Updates paused — reconnecting…')
    expect(head(draw('live-offline', { locale: 'it' }))).toContain('Aggiornamenti in pausa — riconnessione…')
    expect(topBar(draw('window-offline'))).toContain('Updates paused — reconnecting…')
    expect(topBar(draw('window'))).not.toContain('fw-live')
    // owr-b-86 (pin moved, G528): the notice is drawn from liveNoticeOf(live, network) — the stream lost (these words) or no network.
    expect(view).toContain('const notice = liveNoticeOf(model.live, model.network)')
    expect(view).toContain('notice !== null ? (')
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale].shell!
      expect(words['live.paused'], locale).toBeTruthy()
      expect(words['live.live'], locale).toBeUndefined()
      expect(words['live.connecting'], locale).toBeUndefined()
    }
    // On a phone the notice stays (rare and honest). owr-b-21 (pin moved): no Print in the band at all, so no phone rule for it.
    expect(phoneCss).not.toMatch(/\.fw-office-subheader \.fw-live/)
    expect(phoneCss).not.toMatch(/\.fw-live-word \{\s*display: none/)
    expect(phoneCss).not.toContain('fw-band-print')
  })
})


// ── owr-b-9 (O13; the Owner, 2026-11-30: "follow the design"): the designer's rail is Design + Products — her Approvals and My tasks ──
describe('owr-b-9: the person menu holds Approvals and My tasks for a person whose rail has no Today (the designer)', () => {
  it('the rows come from office-nav personMenuPages, after the phone rows and before the profile, each a real link; the shell passes them', () => {
    const items = view.slice(view.indexOf('const personItems: MenuItemDef[] = ['), view.indexOf('// ---- end owr-b-3', view.indexOf('const personItems')))
    expect(items.indexOf('...phoneRows')).toBeLessThan(items.indexOf('...pageRows'))
    expect(items.indexOf('...pageRows')).toBeLessThan(items.indexOf("id: 'profile'"))
    expect(view).toContain('const pageRows: MenuItemDef[] = (model.menuPages ?? []).map((page) => {')
    expect(view).toContain('label: named(page.label)')
    expect(view).toContain('href: toHref(page.href)')
    const shell = readFileSync(new URL('./OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('personMenuPages(permissionCheck(session.permissions), nav)')
    expect(shell).toContain('menuPages, // owr-b-9')
  })
})
// ── end owr-b-9 ──

// ── owr-b-9 (O14): the rail lights the area a page sits in — Our warehouses is the Shipping area's, not Warehouse's ──
describe('owr-b-9: the rail lights the area of the page (the navigation\'s place), not the longest area address', () => {
  const drawAt = (path: string, base: OfficeShellViewModel = model('owner')) =>
    renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'ds-words']) }, createElement(OfficeShellView, { model: { ...base, path, switcher: { ...base.switcher, path } } })))
  const railTags = (html: string) => [...html.slice(html.indexOf('h10-rail')).matchAll(/<a\b[^>]*>/g)].map((match) => match[0]).filter((tag) => tag.includes('class="h10-item'))
  const labelOf = (tag: string) => /aria-label="([^"]+)"/.exec(tag)?.[1]
  const current = (path: string, base?: OfficeShellViewModel) => railTags(drawAt(path, base)).filter((tag) => tag.includes('class="h10-item on"')).map(labelOf)

  it('Ready to ship and Our warehouses light Shipping; Stock lights Warehouse; the Design desk lights Design, Approvals Today', () => {
    expect(current('/warehouse/ready-to-ship')).toEqual(['Shipping'])
    expect(current('/warehouse/our-warehouses')).toEqual(['Shipping'])
    expect(current('/warehouse/stock')).toEqual(['Warehouse'])
    expect(current('/home/design-desk')).toEqual(['Design'])
    expect(current('/home/approvals')).toEqual(['Today'])
    expect(view).toContain('pathname={lit ? toHref(litRowOf(lit.area, lit.item, seconds)) : fullPath}')
  })

  it('the designer: her rail is Design + Products; Approvals (from the person menu) keeps its head and Today\'s pages, and lights no rail row', () => {
    const can = permissionCheck(templateOf('designer')!.permissions)
    const designer: OfficeShellViewModel = { ...model('owner'), nav: officeNavFor(can), places: officePlacesFor(can) ?? undefined, menuPages: personMenuPages(can, officeNavFor(can)) }
    const html = drawAt('/home/approvals', designer)
    expect(railTags(html).map(labelOf)).toEqual(['Design', 'Products'])
    expect(current('/home/approvals', designer)).toEqual([])
    const band = html.slice(html.indexOf('fw-office-subheader'), html.indexOf('id="main-content"'))
    expect(band).toContain('Approvals')
    expect(band).toMatch(/today pages/i) // owr-b-12 (B-1): the head draws no area word; Today's pages stay one toggle away
    // On the Design desk her Design row is lit; the shell reads where a page sits from `places` (the rail from `nav`).
    expect(current('/home/design-desk', designer)).toEqual(['Design'])
    expect(view).toContain('const places = useMemo(() => (model.places ? translateNav(model.places, named) : nav), [model.places, nav, named])')
    const shell = readFileSync(new URL('./OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('officePlacesFor(permissionCheck(session.permissions))')
    expect(shell).toContain('places, // owr-b-9')
  })
})
// ── end owr-b-9 ──

// ---- owr-b-12 (12.5 B-1; BASE look B-1): the search centred, the factory chip icon, the head without its area word, the skip link ----
describe('owr-b-12 B-1 — the office top bar and head as the design draws them', () => {
  const head = (html: string) => html.slice(html.indexOf('<div class="nds-workspace-subheader">'), html.indexOf('<main id="main-content"'))

  it('the search sits in the middle: both sides grow alike, the field keeps the design\'s 520 px; a tablet\'s bar never runs out of the screen', () => {
    expect(css).toMatch(/\.fw-topbar:not\(\.fw-window-bar\) \.fw-topbar-scope \{\s*flex: 1 1 0;\s*min-width: max-content;/)
    expect(css).toMatch(/\.fw-topbar:not\(\.fw-window-bar\) \.fw-topbar-search \{\s*flex: 0 1 calc\(520px \+ 2 \* var\(--nds-space-12\)\);[^}]*min-width: 226px;/)
    // owr-b-32 (32.9, pin moved): the right's basis is the brand's width + the scope's two 12 px gutters (the scope's padding stays in its box
    // at basis 0), so the two sides start equal and the search sits in the middle (design 460–980 at 1440; it was 472–992)
    expect(css).toMatch(/\.fw-topbar:not\(\.fw-window-bar\) \.fw-topbar-utility \{\s*flex: 1 1 calc\(var\(--nds-topbar-brand-w\) \+ 2 \* var\(--nds-space-12\)\);\s*min-width: max-content;\s*justify-content: flex-end;\s*margin-left: 0;/)
    expect(css).toMatch(/\.fw-topbar-scope,\s*\.fw-topbar-utility \{[^}]*padding: 0 var\(--nds-space-12\);/)
    // Under 1280 px the names of the company and the site give, never the buttons: the last one signs out (it stood beyond the edge at 768 px).
    const tablet = css.slice(css.indexOf('@media (max-width: 1279px)'))
    expect(tablet).toMatch(/\.fw-topbar-scope \{\s*flex: 0 1 auto;\s*min-width: 0;/)
    expect(tablet).toMatch(/\.fw-topbar-search \{\s*flex: 1 1 226px;/)
    expect(tablet).toMatch(/\.fw-topbar-utility \{\s*flex: 0 0 auto;\s*margin-left: auto;/)
    expect(tablet).toMatch(/@media \(max-width: 1023px\) \{\s*\.fw-topbar \.fw-usermenu-name,\s*\.fw-topbar \.fw-topbar-chat-words \{\s*display: none;/)
    // The bar's order stays: F · the company chip · the search · the utility row.
    const bar = topBar(draw('owner'))
    const at = ['fw-topbar-brand', 'fw-topbar-scope', 'fw-topbar-search', 'fw-topbar-utility'].map((part) => bar.indexOf(part))
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('the grey words of the search are the bar\'s own grey, readable on its dark ground in light and dark', () => {
    expect(css).toMatch(/\.fw-topbar \.nds-field > input::placeholder \{\s*color: var\(--nds-topbar-field-placeholder\);/)
    const tokens = readFileSync(new URL('../../../../../packages/ui/src/styles/tokens.css', import.meta.url), 'utf8')
    const value = (name: string): string => { const found = new RegExp(`${name}: ([^;]+);`).exec(tokens)?.[1] ?? ''; const inner = /^var\((--[\w-]+)\)$/.exec(found)?.[1]; return inner ? value(inner) : found }
    const light = (hex: string): number => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, at) => sum + c * [0.2126, 0.7152, 0.0722][at]!, 0)
    const [words, ground] = [light(value('--nds-topbar-field-placeholder')), light(value('--nds-topbar-field-bg'))]
    expect((words + 0.05) / (ground + 0.05)).toBeGreaterThanOrEqual(4.5)
  })

  it('the company chip\'s icon is the design\'s factory (lucide Factory), not a building', () => {
    const switcher = readFileSync(new URL('../switcher/view/CompanySwitcherView.tsx', import.meta.url), 'utf8')
    expect(switcher).toContain('<Factory size={15} aria-hidden />')
    expect(switcher).not.toContain('Building2')
    expect(topBar(draw('owner'))).toContain('lucide-factory')
  })

  it('a list head is its title alone: "Orders", "Today" — no area word ("Sales", "Today") beside it', () => {
    for (const id of ['live', 'owner']) expect(head(draw(id)), id).not.toContain('nds-detailhdr-meta')
    expect(view).not.toMatch(/meta=\{above/)
    expect(view).not.toContain('const above =')
  })

  it('the skip link is in the reader\'s language (en "Skip to content", it "Vai al contenuto"); the root layout\'s is hidden in the office', () => {
    const en = draw('owner')
    expect(en).toContain('<a href="#main-content" class="fw-skip">Skip to content</a>')
    expect(draw('owner', { locale: 'it' })).toContain('<a href="#main-content" class="fw-skip">Vai al contenuto</a>')
    expect(en.indexOf('class="fw-skip"')).toBeLessThan(en.indexOf('<header'))
    expect(draw('window')).toContain('<a href="#main-content" class="fw-skip">Skip to content</a>')
    expect(css).toMatch(/\[data-fw-door='office'\] body > \.fw-skip \{\s*display: none;/)
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].shell!['a11y.skipToContent'], locale).toBeTruthy()
  })
})
