import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { resolveActiveNav } from '@/design-system/patterns/shell'
import { navPagePermission } from '@/lib/auth/nav-permissions'
import { ADS_NAV, EBAY_ADS_NAV, GOOGLE_ADS_NAV, META_ADS_NAV, ADS_BASE, type NavItem } from '../_shell/nav'
import { rulesTabHref, RULES_TABS } from '../rules-automation/_shared/tabs'
import {
  ADS_ROOT, PARTS, adsCommands, crumbsAt, followsWhere, fromRailHref, isCommerceHref, isTrailOnly, railHref, railItems, railPath, rowAt, secondMenu, type AdsRow,
} from './menu'

const ADS = join(__dirname, '..')
const APP = join(ADS, '..', '..')
const rows: AdsRow[] = PARTS.flatMap((p) => [p, ...(p.groups ?? []).flatMap((g) => [...g.rows])])
const hrefs = new Set(rows.map((r) => r.href))
/** Old addresses a new page took over: they belong to its row, and their own page sends on to it (held below). */
const takenOver = new Set(rows.flatMap((r) => [...(r.also ?? [])]))
const path = (href: string) => href.split(/[?#]/)[0]!

/** The page.tsx an address draws, through a `[param]` folder where no literal page exists: a folder with only parts in it is no page (`create/quick`). */
function pageOf(address: string): string | null {
  const find = (dir: string, segs: string[]): string | null => {
    if (!existsSync(dir)) return null
    const [seg, ...rest] = segs
    if (seg === undefined) { const page = join(dir, 'page.tsx'); return existsSync(page) ? page : null }
    const dynamic = readdirSync(dir).find((n) => /^\[[^.\]]+\]$/.test(n))
    return find(join(dir, seg), rest) ?? (dynamic ? find(join(dir, dynamic), rest) : null)
  }
  return find(APP, path(address).split('/').filter(Boolean))
}

describe('nothing of the old menus is lost', () => {
  const old = (nav: readonly NavItem[]) => nav.flatMap((n): Array<[string, string]> => (n.external ? [] : [
    [n.label, n.href ?? `${ADS_BASE}/${n.route}`], ...(n.children ?? []).map((c): [string, string] => [c.label, `${ADS_BASE}/${c.route}`]),
  ]))

  it.each([['Amazon', ADS_NAV], ['eBay', EBAY_ADS_NAV], ['Google', GOOGLE_ADS_NAV], ['Meta', META_ADS_NAV]] as const)('every row of the %s rail has a place', (_channel, nav) => {
    // The old "Rules & Automation" row led to an address that sends on to Apply rules, which is a row of its own.
    const missing = old(nav).filter(([, href]) => !hrefs.has(href) && !takenOver.has(href) && href !== `${ADS_BASE}/rules-automation`)
    expect(missing).toEqual([])
  })
  it('the lists the Ad Manager took over send on to it, each to its own part of it', () => {
    const to = Object.fromEntries(rowAt('/marketing/ads/campaigns')!.row.also!.map((a) => [a.slice(ADS_ROOT.length + 1), /movedTo\('([^']+)'/.exec(readFileSync(pageOf(a)!, 'utf8'))?.[1]]))
    expect(to).toEqual({
      portfolios: '/marketing/ads/campaigns?level=portfolios', 'ebay/campaigns': '/marketing/ads/campaigns?chs=ebay&level=campaigns', 'ebay/products': '/marketing/ads/campaigns?chs=ebay&level=ads',
      google: '/marketing/ads/campaigns?chs=google', meta: '/marketing/ads/campaigns?chs=meta',
    })
  })
  it('the lists of eBay that the pages of today took over send on to them, on eBay', () => {
    const to = (a: string) => /movedTo\('([^']+)'/.exec(readFileSync(pageOf(`${ADS_ROOT}/${a}`)!, 'utf8'))?.[1]
    expect([to('ebay/change-log'), to('ebay/digest')]).toEqual(['/marketing/ads/changelog?chs=ebay', '/marketing/ads/changelog?view=weeks&chs=ebay'])
  })
  it('the two old pages about groups of people are a part of Analytics', () => {
    const to = (a: string) => /movedTo\('([^']+)'/.exec(readFileSync(pageOf(`${ADS_ROOT}/${a}`)!, 'utf8'))?.[1]
    expect([to('amc'), to('amc/audiences')]).toEqual(['/marketing/ads/analytics?tab=audiences', '/marketing/ads/analytics?tab=audiences'])
  })
  it('the builders of campaigns and the files of Excel send on to "New campaign & Excel", each to its own part of it', () => {
    const to = (a: string) => /movedTo\([`']([^`']+)[`']/.exec(readFileSync(pageOf(`${ADS_ROOT}/${a}`)!, 'utf8'))?.[1]?.slice(ADS_ROOT.length)
    expect(rowAt(`${ADS_ROOT}/create`)!.row.also).toEqual(['campaign-builder', 'blueprints', 'ebay/campaigns/new', 'bulk'].map((a) => `${ADS_ROOT}/${a}`))
    const old = { 'campaign-builder': '/create', 'campaign-builder/quick': '/create/quick', 'campaign-builder/guided': '/create/guided', 'campaign-builder/single': '/create/single', 'campaign-builder/replicate': '/create/replicate', 'campaign-builder/sp-super-wizard': '/create/super-wizard',
      'ebay/campaigns/new': '/create?chs=ebay', 'ebay/campaigns/new/general': '/create/ebay-general', 'ebay/campaigns/new/priority-manual': '/create/ebay-priority', 'ebay/campaigns/new/priority-smart': '/create/ebay-smart', 'ebay/campaigns/new/offsite': '/create/ebay-offsite', blueprints: '/create?tab=before', bulk: '/create?tab=excel' }
    expect(Object.fromEntries(Object.keys(old).map((a) => [a, to(a)]))).toEqual(old)
    for (const address of Object.values(old)) expect(pageOf(ADS_ROOT + address), address).not.toBeNull()
  })
  it('every tab of the rules pages has a place', () => {
    // A tab that became a view of another page is an address of that page's row (`also`).
    const places = new Set([...hrefs, ...rows.flatMap((r) => r.also ?? [])])
    expect(RULES_TABS.map(rulesTabHref).filter((h) => !places.has(h))).toEqual([])
  })
  it('Share of voice is a part of Rank & share now: its address sends on to it, and its rules stay there', () => {
    expect(rowAt(`${ADS_ROOT}/rules-automation/keyword-tracker`)!.row.also).toEqual([`${ADS_ROOT}/rules-automation/share-of-voice`])
    const page = readFileSync(pageOf(`${ADS_ROOT}/rules-automation/share-of-voice`)!, 'utf8')
    expect(page).toMatch(/rules-automation\/keyword-tracker\?\$\{fromShareOfVoice\(/)
    expect(page).toMatch(/redirect\(workspaceHref\(/)
  })
  it('the help of Amazon and the way back to Commerce stand at the end, in a new tab', () => {
    const last = railItems({}, '/w/business_a/').slice(-2)
    expect(last.map((i) => [i.label, i.external])).toEqual([['Learn about ads', 'https://advertising.amazon.com'], ['Nexus Commerce', '/w/business_a/']])
  })
})

describe('every row leads to a page', () => {
  it.each(rows.map((r) => [r.label, r.href]))('%s → %s', (_label, href) => { expect(pageOf(href)).not.toBeNull() })
  it('ids are unique inside a part, and a planned row says so on its page', () => {
    for (const p of PARTS) { const ids = (p.groups ?? []).flatMap((g) => g.rows.map((r) => r.id)); expect(new Set(ids).size).toBe(ids.length) }
    for (const r of rows.filter((x) => x.planned)) expect(readFileSync(pageOf(r.href)!, 'utf8')).toContain('<PlannedPage')
  })
  it('a planned page only leads to pages that exist', () => {
    for (const r of rows.filter((x) => x.planned)) {
      const links = [...readFileSync(pageOf(r.href)!, 'utf8').matchAll(/href: '([^']+)'/g)].map((m) => m[1]!)
      expect(links.length).toBeGreaterThan(0)
      for (const href of links) expect(pageOf(href), href).not.toBeNull()
    }
  })
  it('a page of Commerce opens in a new tab; every other row is inside the platform', () => {
    for (const r of rows) expect(isCommerceHref(r.href), r.href).toBe(r.commerce === true)
  })
  it('every row of the platform needs the advertising permission', () => {
    for (const r of rows.filter((x) => !x.commerce)) expect(navPagePermission(path(r.href)), r.href).toBe('pages.advertising')
  })
})

describe('where am I', () => {
  const at = (p: string) => { const x = rowAt(p); return x && [x.part.id, x.row.id] }
  it.each([
    ['/marketing/ads', 'overview', 'overview'],
    ['/marketing/ads/dashboard', 'overview', 'overview'],
    ['/marketing/ads/ebay', 'overview', 'overview'],
    ['/marketing/ads/campaigns/c1/ad-groups/g1', 'manager', 'manager'],
    ['/marketing/ads/portfolios/p1', 'manager', 'manager'],
    ['/marketing/ads/ebay/campaigns/c1', 'manager', 'manager'],
    ['/marketing/ads/create/super-wizard', 'create', 'create'],
    ['/marketing/ads/ebay/campaigns/new/general', 'create', 'create'],
    ['/marketing/ads/campaign-builder/quick', 'create', 'create'],
    ['/marketing/ads/bulk', 'create', 'create'],
    ['/marketing/ads/rules-automation/control-room', 'rules', 'control'],
    ['/marketing/ads/rules-automation/bid', 'rules', 'bid'],
    ['/marketing/ads/rules-automation/budget-schedules', 'rules', 'budgets'],
    ['/marketing/ads/rules-automation/budget/new-schedule', 'rules', 'budgets'],
    ['/marketing/ads/rules-automation/builder/bid', 'rules', 'control'],
    ['/marketing/ads/rules-automation/apply-rules', 'rules', 'control'],
    ['/marketing/ads/rules-automation/automations', 'rules', 'control'],
    ['/marketing/ads/autopilot', 'rules', 'control'],
    ['/marketing/ads/amc/audiences', 'analytics', 'numbers'],
    ['/marketing/ads/reporting/search-term', 'reports', 'reports'],
    ['/marketing/ads/reporting/brand-metrics', 'reports', 'reports'],
    ['/marketing/ads/ebay/change-log', 'log', 'log'],
    ['/marketing/ads/ebay/digest', 'log', 'log'],
    // One page with parts: an address without its part is the first one.
    ['/marketing/ads/trust', 'settings', 'settings'],
    ['/marketing/ads/settings', 'settings', 'settings'],
    ['/marketing/ads/suggestions', 'suggestions', 'suggestions'],
  ])('%s is %s › %s', (p, part, row) => { expect(at(p)).toEqual([part, row]) })
  it('an address of nobody is nowhere', () => { expect(at('/marketing/ads/xyz')).toBeNull(); expect(at('/marketing/adsx')).toBeNull() })

  it('the rail marks exactly one row, and only its own section', () => {
    const items = railItems({}, '/')
    const marked = (p: string) => {
      const now = railPath(p), sections = items.filter((i) => [i, ...(i.children ?? [])].some((x) => now === x.href || now.startsWith(`${x.href}/`)))
      return [sections.map((s) => s.label), resolveActiveNav(items, now)] as const
    }
    expect(marked('/marketing/ads/campaigns')).toEqual([['Ad Manager'], { href: '/marketing/ads/campaigns', depth: 1 }])
    expect(marked('/marketing/ads/rules-automation/control-room')).toEqual([['Rules & automation'], { href: '/marketing/ads/rules-automation/control-room', depth: 2 }])
    // The address of the Overview is the start of every other one: it is marked only when it is the page.
    expect(marked('/marketing/ads')).toEqual([['Overview'], { href: '/marketing/ads/', depth: 1 }])
    expect(marked('/marketing/ads/ebay/campaigns/c1')).toEqual([['Ad Manager'], { href: '/marketing/ads/campaigns', depth: 1 }])
    expect(marked('/marketing/ads/ebay/campaigns/new')[0]).toContain('New campaign & Excel')
    for (const r of rows) expect(fromRailHref(railHref(r.href))).toBe(r.href)
  })
  it('the crumbs', () => {
    const words = (p: string, own?: string) => crumbsAt(p, own).map((c) => c.label)
    expect(words('/marketing/ads')).toEqual(['Advertising'])
    expect(words('/marketing/ads/campaigns')).toEqual(['Advertising', 'Ad Manager'])
    expect(words('/marketing/ads/rules-automation/control-room')).toEqual(['Advertising', 'Rules & automation', 'Control room'])
    expect(words('/marketing/ads/rules-automation/bid', 'New rule')).toEqual(['Advertising', 'Rules & automation', 'Bids', 'New rule'])
    expect(words('/marketing/ads/ebay/campaigns/c1')).toEqual(['Advertising', 'Ad Manager'])
    expect(words('/marketing/ads/xyz')).toEqual(['Advertising'])
  })
})

describe('the second menu', () => {
  const draw = { icon: () => createElement('i'), href: (r: AdsRow) => `/w/b${r.href}` }
  it('only in a part with subpages, with the current page marked once', () => {
    expect(secondMenu('/marketing/ads/suggestions', {}, draw)).toBeNull()
    const menu = secondMenu('/marketing/ads/rules-automation/bid', { bids: 10, budget: 0 }, draw)!
    expect(menu.title).toBe('Rules & automation')
    const items = menu.groups.flatMap((g) => [...g.items])
    expect(items.filter((i) => i.active).map((i) => i.id)).toEqual(['bid'])
    expect(items.find((i) => i.id === 'bid')).toMatchObject({ badge: 10, badgeTone: 'yellow', href: '/w/b/marketing/ads/rules-automation/bid' })
    expect(items.find((i) => i.id === 'budgets')!.badge).toBeUndefined()
    expect(items.find((i) => i.id === 'fleet')).toMatchObject({ target: '_blank' })
  })
  it('no page of the menu is only planned any more; one that is says so', () => {
    const rows = PARTS.flatMap((p) => (p.groups ? p.groups.flatMap((g) => [...g.rows]) : [p]))
    expect(rows.filter((r) => r.planned).map((r) => r.label)).toEqual([])
    for (const at of ['analytics', 'settings']) expect(secondMenu(`/marketing/ads/${at}`, {}, draw)!.groups[0]!.items.every((i) => i.badge === undefined), at).toBe(true)
  })
})

describe('with only eBay chosen', () => {
  const draw = { icon: () => createElement('i'), href: (r: AdsRow) => r.href }, menu = (counts = {}, onlyEbay = true) => secondMenu('/marketing/ads/rules-automation/bid', counts, draw, onlyEbay)!
  it('the second menu says what works there, and below what only Amazon has', () => {
    const { title, groups } = menu()
    expect(title).toBe('Rules & automation, eBay')
    expect(groups.slice(0, 2).map((g) => [g.label, g.items.map((i) => i.label)])).toEqual([['Works on eBay', ['Control room', 'Rates and bids', 'Budgets', 'Keyword harvest', 'Negative targeting']], ['Only on Amazon', ['Hourly bids', 'Placements', 'Rank & share']]])
  })
  it('no page is lost, and the page a person is on stays marked', () => {
    const ids = (onlyEbay: boolean) => menu({}, onlyEbay).groups.flatMap((g) => g.items.map((i) => i.id)).sort()
    expect(ids(true)).toEqual(ids(false)); expect(menu().groups.flatMap((g) => [...g.items]).filter((i) => i.active).map((i) => i.id)).toEqual(['bid'])
  })
  it('the questions of the Amazon rules are not counted beside a page of eBay', () => {
    const badge = (onlyEbay: boolean) => menu({ bids: 141 }, onlyEbay).groups.flatMap((g) => [...g.items]).find((i) => i.id === 'bid')!.badge
    expect([badge(false), badge(true)]).toEqual([141, undefined])
  })
  it('the crumbs say the name of the page', () => { expect(crumbsAt('/marketing/ads/rules-automation/bid', undefined, true).at(-1)!.label).toBe('Rates and bids'); expect(crumbsAt('/marketing/ads/rules-automation/budget', undefined, true).at(-1)!.label).toBe('Budgets') })
  it('a part without such pages has the menu of before', () => { expect(secondMenu('/marketing/ads/settings', {}, draw, true)!.title).toBe('Ads settings') })
})

describe('the frame and the pages fit together', () => {
  const pages: string[] = []
  const walk = (dir: string, at: string) => { for (const n of readdirSync(dir)) { const f = join(dir, n); if (statSync(f).isDirectory()) walk(f, `${at}/${n}`); else if (n === 'page.tsx') pages.push(at) } }
  walk(ADS, ADS_ROOT)
  const HEAD = /<(AdsPageHeader|AdsPageHead|AdsPage|CampaignDetailHeader|AdsOwnHead|PlannedPage)\b/
  /** Does the page, or a part of it in its own folder, draw the head band? */
  const drawsHead = (at: string) => {
    const dir = join(ADS, at.slice(ADS_ROOT.length))
    const own = readdirSync(dir).filter((n) => n.endsWith('.tsx') && !n.includes('.vitest.')).map((n) => join(dir, n))
    const from = [...readFileSync(join(dir, 'page.tsx'), 'utf8').matchAll(/from '(\.\.?\/[^']+)'/g)].map((m) => `${join(dir, m[1]!)}.tsx`).filter(existsSync)
    return [...own, ...from].some((f) => HEAD.test(readFileSync(f, 'utf8')))
  }
  it('every page has one head: its own band, or the line of crumbs the frame gives it', () => {
    const none: string[] = [], two: string[] = []
    for (const at of pages) {
      const address = at.replace(/\[[^\]]+\]/g, 'x'), src = readFileSync(join(ADS, at.slice(ADS_ROOT.length), 'page.tsx'), 'utf8')
      if (/\b(redirect|movedTo)\(|\bnotFound\(\)\n/.test(src)) continue
      // An old address that sends on in the browser and draws nothing.
      if (/\brouter\.replace\(/.test(src) && /^  return null$/m.test(src) && !/<(?!Suspense\b|Go\b)[A-Z]/.test(src)) continue
      if (isTrailOnly(address) === drawsHead(at)) (drawsHead(at) ? two : none).push(at)
    }
    expect({ none, two }).toEqual({ none: [], two: [] })
  })
  it('links take the choice along only to pages that follow it', () => {
    for (const r of rows) expect(followsWhere(r.href), r.href).toBe(r.where === true && !r.commerce)
  })
  it('a page that only starts like one that follows the choice does not follow it', () => {
    expect(followsWhere('/marketing/ads/ebay/campaignsx')).toBe(false)
    expect(followsWhere('/marketing/ads/ebay/automation')).toBe(false)
    expect(followsWhere('/marketing/ads/campaigns/c1')).toBe(true)
  })
  it('the search has one command for each page', () => {
    const all = adsCommands()
    expect(new Set(all.map((c) => c.href)).size).toBe(all.length)
    expect(all.map((c) => c.label)).toContain('Go to Hourly bids (Advertising)')
    // Pages of before that are a part of another page now: the search still opens them with one press.
    const to = (word: string) => all.find((c) => c.label.includes(word))?.href.slice(ADS_ROOT.length)
    expect([to('Excel files'), to('Map of the ads'), to('limits of campaigns'), to('Audiences'), to('Weeks'), to('Rules of rank')]).toEqual(['/create?tab=excel', '/rules-automation/control-room?tab=map', '/rules-automation/control-room?tab=campaigns', '/analytics?tab=audiences', '/changelog?view=weeks', '/rules-automation/keyword-tracker?view=rules'])
    for (const c of all) expect(pageOf(c.href), c.href).not.toBeNull()
    expect(all.some((c) => c.href.includes('what-works'))).toBe(true); expect(all.some((c) => c.href.endsWith('/ads/settings'))).toBe(true)
  })
})
