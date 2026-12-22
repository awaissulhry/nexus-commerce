import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { officeAreaDeclarations } from '../../shell/nav/office-nav'
import { PORTAL_AREAS } from '../../portal/shell/nav/portal-nav'
import { TASK_ROUTES } from '../../floor/tasks/routes'
import { LOCALES } from './locales'
import { CATALOGUE } from './messages'
import { PRODUCT_NAME, pageTitle, pageTitleText } from './page-title'

/**
 * Glitch hunt gh-b-16 (B28): every browser tab names its page in the person's language — `<page name> · Nexus Factory`, the page
 * name as the menu says it — never a fixed English title. The helper (page-title.ts) and the rule every page is held to.
 */

const request = vi.hoisted(() => ({ cookie: undefined as string | undefined, acceptLanguage: undefined as string | undefined }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'factory_locale' && request.cookie !== undefined ? { name, value: request.cookie } : undefined) }),
  headers: async () => new Headers(request.acceptLanguage ? { 'accept-language': request.acceptLanguage } : {}),
}))

afterEach(() => {
  request.cookie = undefined
  request.acceptLanguage = undefined
})

describe('pageTitle — the page name in the person\'s language, then the product\'s name', () => {
  it('says the menu\'s own words in Italian and in English', () => {
    expect(pageTitleText('it', 'shell:nav.sales.orders')).toBe(`${CATALOGUE.it.shell!['nav.sales.orders']} · Nexus Factory`)
    expect(pageTitleText('en', 'shell:nav.sales.orders')).toBe('Orders · Nexus Factory')
    expect(pageTitleText('it', 'shell:nav.sales.orders')).toBe('Ordini · Nexus Factory')
    expect(PRODUCT_NAME).toBe('Nexus Factory')
  })

  it('the person\'s own language wins over the cookie and the browser', async () => {
    request.cookie = 'it'
    request.acceptLanguage = 'it-IT,it;q=0.9'
    expect(await pageTitle('shell:nav.sales.orders', async () => 'en')()).toEqual({ title: 'Orders · Nexus Factory' })
    request.cookie = 'en'
    expect(await pageTitle('shell:nav.sales.orders', async () => 'it')()).toEqual({ title: 'Ordini · Nexus Factory' })
  })

  it('nobody known: as the root layout — the language cookie, else the browser\'s, else Italian', async () => {
    request.cookie = 'en'
    expect(await pageTitle('shell:nav.sales.orders', async () => null)()).toEqual({ title: 'Orders · Nexus Factory' })
    expect(await pageTitle('shell:nav.sales.orders')()).toEqual({ title: 'Orders · Nexus Factory' })
    request.cookie = undefined
    request.acceptLanguage = 'de-DE,en-GB;q=0.8,it;q=0.5'
    expect(await pageTitle('shell:nav.sales.orders')()).toEqual({ title: 'Orders · Nexus Factory' })
    request.acceptLanguage = undefined
    expect(await pageTitle('shell:nav.sales.orders')()).toEqual({ title: 'Ordini · Nexus Factory' })
  })
})

// ---- the rule: every page names itself through the helper --------------------------------------------------------------------

const APP = fileURLToPath(new URL('../../app', import.meta.url))
const posix = (path: string) => path.split(sep).join('/')

/** Every page file under src/app (the design index, `/design`, exists only under `next dev`: page.design.tsx, not held here). */
function pagesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return pagesUnder(path)
    return entry.name === 'page.tsx' ? [posix(relative(APP, path))] : []
  })
}

/** Pages that draw no page of their own (they send the person on) or already name themselves in the reader's words. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  'page.tsx': 'the bare address: sends to the sign-in or the office',
  '(office)/w/[company]/page.tsx': 'the office entry: sends to the first page the person may open',
  '(office)/w/[company]/home/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/sales/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/products/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/production/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/finance/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/people/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/warehouse/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/planning/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/purchasing/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/quality/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/compliance/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/plant/page.tsx': 'an area entry: sends to its first page',
  '(office)/w/[company]/production/cutting/[id]/page.tsx': 'an old address: sends to the work order\'s Cutting tab',
  '(office)/w/[company]/admin/documents/templates/[templateId]/page.tsx': 'an old address: sends to How papers look',
  '(office)/w/[company]/people/employees/badges/page.tsx': 'an old address: sends to Employees with those people ticked in Print badges',
  '(office)/tech-pack/[code]/page.tsx': 'the tech pack\'s QR: sends to the PDF window of the person\'s company',
  '(links)/l/page.tsx': 'a one-off link: each link\'s own task draws its heading, none names the page before the token is read',
  '(portal)/p/signin/page.tsx': 'the portal sign-in: its layout names it in the request\'s language (portal-signin meta.title)',
  '(portal)/p/signin/continue/page.tsx': 'the portal sign-in: its layout names it in the request\'s language (portal-signin meta.title)',
  '(portal)/p/signin/privacy/page.tsx': 'names itself in the request\'s language (portal-signin meta.privacyTitle)',
}

const HELPER = /\b(pageTitle|officeTitle|portalTitle)\(([^)]*)\)/
const KEY = /['"]([a-z0-9-]+:[A-Za-z0-9_.]+)['"]/g

interface Titled {
  /** The file that names the page: the page itself, or a client page's own folder layout. */
  file: string
  helper: string
  keys: string[]
}

/** How a page is named: through the helper in the page, or — a client page cannot export metadata — in its folder's layout. */
function titleOf(page: string): Titled | null {
  const read = (file: string): Titled | null => {
    if (!existsSync(join(APP, file))) return null
    const source = readFileSync(join(APP, file), 'utf8')
    const call = HELPER.exec(source)
    if (!call || !/export (const|async function) generateMetadata\b/.test(source)) return null
    return { file, helper: call[1]!, keys: [...call[2]!.matchAll(KEY)].map((match) => match[1]!) }
  }
  const own = read(page)
  if (own) return own
  const client = /^'use client'/m.test(readFileSync(join(APP, page), 'utf8'))
  return client ? read(posix(join(dirname(page), 'layout.tsx'))) : null
}

/** The address a page answers (route groups dropped, `/w/[company]` dropped for the office, `/p/[party]` for the portal). */
const routeOf = (page: string): string => `/${posix(dirname(page))}`.replace(/\/\([a-z]+\)/g, '').replace(/^\/w\/\[company\]/, '').replace(/^\/p\/\[party\]/, '').replace(/\/\.$/, '') || '/'

const PAGES = pagesUnder(APP).sort()
const TITLED = PAGES.filter((page) => !(page in EXCEPTIONS))

describe('every page names itself through the helper (gh-b-16)', () => {
  it('a page has its title from pageTitle / officeTitle / portalTitle, or is a named exception', () => {
    expect(PAGES.length).toBeGreaterThan(300)
    expect(TITLED.filter((page) => !titleOf(page))).toEqual([])
    expect(Object.keys(EXCEPTIONS).filter((page) => !PAGES.includes(page))).toEqual([])
  })

  it('an office page reads the office person\'s language, a portal page the portal person\'s, the others the request\'s', () => {
    const wrong = TITLED.flatMap((page) => {
      const helper = titleOf(page)?.helper
      const want = page.startsWith('(office)/') ? 'officeTitle' : page.startsWith('(portal)/p/[party]') ? 'portalTitle' : 'pageTitle'
      return helper === want ? [] : [`${page}: ${helper} (wants ${want})`]
    })
    expect(wrong).toEqual([])
  })

  it('every title key exists, not empty, in every language', () => {
    const missing = TITLED.flatMap((page) =>
      (titleOf(page)?.keys ?? []).flatMap((key) => {
        const [namespace, path] = key.split(':') as [string, string]
        return LOCALES.filter((locale) => !CATALOGUE[locale][namespace]?.[path]?.trim()).map((locale) => `${page}: ${key} (${locale})`)
      }),
    )
    expect(missing).toEqual([])
    expect(TITLED.filter((page) => (titleOf(page)?.keys.length ?? 0) === 0)).toEqual([])
  })

  it('no page or layout keeps a fixed title of its own (the root layout and the floor app keep the product\'s name)', () => {
    const KEPT: Readonly<Record<string, string>> = { 'layout.tsx': 'Nexus Factory', '(floor)/layout.tsx': 'Nexus Factory · Floor' }
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /^(page|layout)\.tsx$/.test(entry.name) ? [join(dir, entry.name)] : []))
    const fixed = files(APP).flatMap((path) => {
      const source = readFileSync(path, 'utf8')
      const start = source.search(/export const metadata\b/)
      if (start < 0) return []
      const line = source.slice(start, source.indexOf('\n', start))
      const block = /\}\s*$/.test(line) ? line : source.slice(start, source.indexOf('\n}', start) + 2)
      const title = /\btitle:\s*'([^']*)'/.exec(block)?.[1]
      const file = posix(relative(APP, path))
      return title === undefined || KEPT[file] === title ? [] : [`${file}: ${title}`]
    })
    expect(fixed).toEqual([])
  })

  it('a page in a menu says the menu\'s own words: the office navigation, the portal\'s, the floor\'s tiles', () => {
    const office = new Map<string, string>()
    const rows = (items: readonly { href: string; label: string; children?: readonly { href: string; label: string }[] }[]): void => {
      for (const item of items) {
        office.set(item.href, item.label)
        rows(item.children ?? [])
      }
    }
    for (const { area } of officeAreaDeclarations()) for (const section of area.sections ?? []) rows(section.items)
    const portal = new Map<string, Set<string>>()
    const add = (href: string, label: string) => portal.set(href, (portal.get(href) ?? new Set()).add(`portal:${label}`))
    for (const area of PORTAL_AREAS) {
      if (area.pages) for (const page of area.pages.filter((row) => row.built)) add(page.href, page.label)
      else if (area.built) add(area.href, area.label)
    }
    const floor = new Map(Object.entries(TASK_ROUTES).map(([task, route]) => [route, `floor:tile.${task}`]))
    const wrong = TITLED.flatMap((page) => {
      const route = routeOf(page)
      const keys = titleOf(page)?.keys ?? []
      if (page.startsWith('(office)/w/') && office.has(route)) return keys.join() === office.get(route) ? [] : [`${page}: ${keys.join()} (menu: ${office.get(route)})`]
      if (page.startsWith('(portal)/p/[party]') && portal.has(route)) {
        const want = [...portal.get(route)!]
        return want.every((label) => keys.includes(label)) && keys.every((key) => want.includes(key)) ? [] : [`${page}: ${keys.join()} (menu: ${want.join()})`]
      }
      if (page.startsWith('(floor)/') && floor.has(route)) return keys.join() === floor.get(route) ? [] : [`${page}: ${keys.join()} (tile: ${floor.get(route)})`]
      return []
    })
    expect(wrong).toEqual([])
    expect(office.size).toBeGreaterThan(140)
  })

  it('every page name in `titles` is a page\'s (nothing unused)', () => {
    const used = new Set(TITLED.flatMap((page) => titleOf(page)?.keys ?? []))
    expect(Object.keys(CATALOGUE.en.titles ?? {}).filter((key) => !used.has(`titles:${key}`))).toEqual([])
    expect(Object.keys(CATALOGUE.en.titles ?? {}).length).toBeGreaterThan(0)
  })
})
