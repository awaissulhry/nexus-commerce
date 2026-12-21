import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { PORTAL_PRICES } from '../lib/prices-sheet/fixtures'
import { PricesSheet, type PricesSheetProps } from '../lib/prices-sheet/view/PricesSheet'
import { render, textOf } from '../lib/record-thread/parts/testing'

/**
 * owr-gh-c-visual-p4 (glitch hunt, visual review lane BUILD-C): the portal keeps its words — the supplier's Lines head whole (V14-P15),
 * no "·" at the start of a wrapped reference line (V14-P16), "Our check" says "As we have it" (V14-P21), the prices foot says Offline
 * with the page's own "No connection" (V13-P26), the production list's Waiting-on pill and urgency note whole, its chips wrap on a
 * phone and its search comes before the first group (V13-P27).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('V14-P15 the supplier\'s Purchase orders: the Lines head has room', () => {
  const view = source('./supplier/orders/view/OrdersListView.tsx')
  it('Lines 110 px at least ("Lines" 30 px / "Righe" 32 px beside the menu button); Order keeps its share; Status and Delivery give', () => {
    expect(view).toContain("column('lines', t('col.lines'), LinesCell, { flex: 0.5, minWidth: 110 })")
    expect(view).toContain("column('order', t('col.order'), OrderCell, { flex: 1.5, minWidth: 240 })")
    expect(view).toContain("column('status', t('col.status'), StatusCell, { flex: 1.1, minWidth: 190 })")
    expect(view).toContain("column('delivery', t('col.delivery'), DeliveryCell, { flex: 1, minWidth: 170 })")
  })
})

// FR-3 (fix round 2026-12-21, R1 #6): V14-P16's trailing dot ("Your ref. X ·" at a line's end) was called a fault too — now no dot at a
// wrap. This pins the CSS only: the screen and keyboard check (360 / 390 / 720 px, Tab to each copy button) is the real test.
describe('V14-P16 the band\'s two references: a "·" only between two references on one line, none at a wrap', () => {
  const css = source('./shell/portal-shell.css')
  const rule = (selector: string): string => {
    const start = css.indexOf(`${selector} {`)
    expect(start, selector).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('}', start) + 1)
  }

  it('the DS dot is hidden; every reference starts with a dot of one fixed width (hidden from a screen reader)', () => {
    expect(rule(".fw-portal .nds-refpair[data-layout='inline'] .nds-ref-sep")).toMatch(/display: none;/)
    const dot = rule(".fw-portal .nds-refpair[data-layout='inline'] > .nds-ref::before")
    expect(dot).toMatch(/content: '·';\s*content: '·' \/ '';/)
    expect(dot).toMatch(/flex: 0 0 var\(--fw-ref-dot\);/)
  })

  it('the pair moves that dot and the reference\'s gap to the left and clips that strip only: the first dot of every line is never seen', () => {
    const pair = rule(".fw-portal .nds-refpair[data-layout='inline']")
    expect(pair).toMatch(/--fw-ref-dot: 8px;/)
    expect(pair).toMatch(/--fw-ref-lead: calc\(var\(--fw-ref-dot\) \+ var\(--nds-space-4\)\);/)
    expect(pair).toMatch(/margin-left: calc\(-1 \* var\(--fw-ref-lead\)\);/)
    // Top, right and bottom stay open by 8 px: the copy button's focus ring (2 px outline, 1 px offset) is never cut.
    expect(pair).toMatch(/clip-path: inset\(-8px -8px -8px var\(--fw-ref-lead\)\);/)
  })

  it('the old trailing dot is gone: no reference ends with a dot', () => {
    expect(css).not.toMatch(/\.nds-ref:has\(\+ \.nds-ref\)::after/)
  })
})

describe('V14-P21 the supplier\'s Profile: "Our check" is never blank', () => {
  const view = source('./supplier/profile/view/ProfileSections.tsx')
  it('an address with nothing waiting reads "As we have it" (quiet), in the cell and in its words (phone card, hover)', () => {
    expect(view).toContain("data.state === 'CURRENT' ? <span className=\"fw-psprof-muted\">{t('profile.line.CURRENT')}</span> : <StateCell t={t} state={data.state} />")
    expect(view).toContain("valueGetter: (params) => (params.data ? t(`profile.line.${params.data.state}`) : ''), cellRenderer: CheckCell")
    const words = (lang: 'en' | 'it') => JSON.parse(source(`../../messages/${lang}/portal-supplier-profile.json`)) as { profile: { line: Record<string, string> } }
    expect(words('en').profile.line.CURRENT).toBe('As we have it')
    expect(words('it').profile.line.CURRENT).toBe('Come l’abbiamo noi')
  })
})

describe('V13-P26 the prices sheet\'s foot: Live only while connected', () => {
  const props = (offline: boolean | undefined): PricesSheetProps => ({
    door: 'portal',
    read: PORTAL_PRICES,
    loading: false,
    reloading: false,
    error: null,
    tab: 'all',
    onTab: () => undefined,
    query: '',
    onQuery: () => undefined,
    mayPrice: false,
    mayTake: false,
    flashKeys: [],
    note: null,
    acts: { send: false, confirm: false, withdraw: false, askCancel: false, deleteDraft: false, addToDraft: false },
    hrefOf: () => '#',
    onAct: async () => ({ ok: true, count: 0 }),
    ...(offline === undefined ? {} : { offline }),
  })
  /** The foot's live line: its class and its words. */
  const foot = (html: string) => {
    const match = /<span class="(fw-prs-live[^"]*)">([\s\S]*?)<\/span>/.exec(html)
    return match ? `${match[1]} | ${textOf(match[2] ?? '')}` : ''
  }

  it('connected: the green "Live · last change"; no connection: "Offline · last change", grey, in en and it', () => {
    expect(foot(render(createElement(PricesSheet, props(undefined))))).toMatch(/^fw-prs-live \| Live · last change \d\d:\d\d$/)
    expect(foot(render(createElement(PricesSheet, props(false))))).toMatch(/^fw-prs-live \| Live · last change \d\d:\d\d$/)
    expect(foot(render(createElement(PricesSheet, props(true))))).toMatch(/^fw-prs-live is-offline \| Offline · last change \d\d:\d\d$/)
    expect(foot(render(createElement(PricesSheet, props(true)), 'it'))).toMatch(/^fw-prs-live is-offline \| Non in linea · ultima modifica \d\d:\d\d$/)
  })

  it('both doors hand the sheet their connection: the portal\'s no-connection hook, the office\'s network and live state', () => {
    expect(source('./customer/prices/sheet/PricesPage.tsx')).toContain('offline={offline}')
    expect(source('./customer/prices/sheet/PricesPage.tsx')).toContain('const offline = useOffline()')
    const office = source('../areas/finance/prices-by-customer/PricesByCustomerPage.tsx')
    expect(office).toContain("const offline = useBrowserNetwork() === 'offline' || live === 'offline'")
    expect(office).toContain('offline={offline}')
  })
})

describe('V13-P27 the customer\'s My production', () => {
  const view = source('./customer/production/view/ProductionListView.tsx')
  const css = source('./customer/production/production.css')

  it('the Waiting-on pill whole ("Waiting on you · 12 d", 147 px + 26), the urgency pill whole ("Urgente – richiesto" 118 + 26)', () => {
    expect(view).toContain("WaitingCell, { flex: 1, minWidth: 180 }")
    expect(view).toContain("UrgencyCell, { flex: 0.8, minWidth: 128 }")
    expect(view).toContain("SentCell, { flex: 0.55, minWidth: 100 }")
  })

  it('who set the urgency and why on up to two lines, all of it on hover', () => {
    expect(view).toContain('<span className="fw-pprod-sub fw-pprod-clip2" title={cell.note}>')
    expect(css).toMatch(/\.fw-pprod-clip2 \{[^}]*-webkit-line-clamp: 2;[^}]*white-space: normal;/)
  })

  it('on a phone the chips wrap — never a row scrolled past the edge with nothing to say so', () => {
    expect(css).not.toMatch(/\.fw-pprod-chips \{[^}]*flex-wrap: nowrap/)
    expect(css).toMatch(/\.fw-pprod-chips \{\s*display: flex;\s*flex-wrap: wrap;/)
  })

  it('a grouped list on a phone: the search, the whole count and the tools come before the first group, and stay when it folds', () => {
    const frame = source('../list-frame/ListFrame.tsx')
    const start = frame.indexOf('// ── B-TH-241: a grouped list on a phone')
    const grouped = frame.slice(start, frame.indexOf('// ── end B-TH-241 ──', start))
    const head = grouped.indexOf('className="fw-list-cards fw-list-cards-head"')
    expect(head).toBeGreaterThan(0)
    expect(head).toBeLessThan(grouped.indexOf('{groups.groups.map('))
    expect(grouped.slice(0, grouped.indexOf('{groups.groups.map('))).toContain('search={search}')
    expect(grouped).not.toContain('index === 0')
    expect(source('../list-frame/list-frame.css')).toMatch(/\.fw-list-cards-head > \.nds-cardlist-cards \{\s*display: none;\s*\}/)
  })
})
