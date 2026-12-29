import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ColDef } from '@nexus/ui/grid'
import { DRILL_KEYS, fingerprintLine } from '@nexus/factory-domain/ops/drills'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES, type Locale } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor, placeholdersOf } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { OFFICE_PAGES, officeNavFor } from '../../../shell/nav/office-nav'
import { designScreen as rolesScreen } from '../roles/fixtures'
import { ATTENTION_KINDS, DRILL_STATES, PROTECTION_FACTS, PROTECTION_STATES, REFUSAL_CODES, STATUS_PARTS, STATUS_STATES, type AttentionItem, type Drill, type StatusLine, type TwoFactorRole } from './api'
import { designScreen } from './fixtures'
import { PRICE_HOLDERS } from './fixtures' // F-CP-145
import { rolePermissions } from '../../../shell/design-data' // F-CP-145
import { designScreen as jobsScreen } from './jobs/fixtures'
import { bulkHeld, canTake, changesFor, drillFormErrors, drillPreview, emptyDrillForm, overallOf, refusalWords, rowHeld, STATUS_LINKS, sizeWords, statusWords } from './model'
import { grainsShown, MAKE_PRICE_ROLE, priceHolderCount, reachWords, securityCan, withoutTwoFactorOf } from './model' // F-CP-145
import { adminHref } from '../shared/model'
import { attentionColumns, attentionWords } from './view/AttentionSection'
import { drillColumns, twoFactorColumns } from './view/SecurityView'

/**
 * SCR-166 Security & health (B-W2a-36), with the parts it adds to SCR-012 (Role › Scope rules › Two-factor) and SCR-165
 * (Needs attention): every word in it and en with the same placeholders, every key the code names
 * (literally or from an enum) exists, the page's rules, every design case drawn in both languages with no key left on
 * screen, and each list's cells drawn alone (AG Grid draws cells only in a browser).
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const NAMESPACE = 'admin-security'
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') && entry.name !== 'fixtures.ts' ? [path] : []
  })
const words = (locale: Locale) => CATALOGUE[locale][NAMESPACE] ?? {}
const has = (key: string) => LOCALES.every((locale) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale)))
const LEFT_KEY = /\bsec\.[a-zA-Z]+(?:\.[a-zA-Z_]+)+\b/

describe('the words of Security & health', () => {
  it('has the same keys and placeholders in it and en, all under sec.', () => {
    const en = words('en')
    const itc = words('it')
    expect(Object.keys(en).length).toBeGreaterThan(200)
    expect(Object.keys(itc).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(en)) {
      expect(key.startsWith('sec.'), key).toBe(true)
      expect(en[key]?.trim(), `en ${key}`).not.toBe('')
      expect(itc[key]?.trim(), `it ${key}`).not.toBe('')
      expect(placeholdersOf(itc[key] ?? ''), `placeholders of ${key}`).toEqual(placeholdersOf(en[key] ?? ''))
    }
  })

  it('has every key its code names, literally or from an enum', () => {
    const pattern = /['"`](sec\.[A-Za-z0-9_.]*[A-Za-z0-9_])['"`]/g
    const keys = new Set<string>()
    for (const folder of ['security', 'roles', 'overview']) for (const file of sources(join(ROOT, folder))) for (const match of readFileSync(file, 'utf8').matchAll(pattern)) keys.add(match[1]!)
    const built = [
      ...STATUS_PARTS.map((part) => `sec.part.${part}`),
      ...STATUS_STATES.map((state) => `sec.state.${state}`),
      ...['api.ok', 'database.ok', 'scheduled.unknown', 'backups.unknown'].map((key) => `sec.status.${key}`),
      ...PROTECTION_FACTS.flatMap((fact) => [`sec.protection.label.${fact}`, `sec.protection.hint.${fact}`]),
      ...PROTECTION_STATES.map((state) => `sec.protection.state.${state}`),
      ...DRILL_KEYS.map((key) => `sec.drill.key.${key}`),
      ...['PASSED', 'FAILED'].flatMap((result) => [`sec.drill.result.${result}`, `sec.drill.would.${result}`]),
      ...['floor', 'money', 'template'].map((lock) => `sec.tf.lock.${lock}`),
      ...REFUSAL_CODES.map((code) => `sec.tf.refusal.${code}`),
      ...DRILL_STATES.filter((state) => state !== 'ok').map((state) => `sec.attention.drill.${state}`),
    ]
    expect(keys.size).toBeGreaterThan(150)
    expect([...keys, ...built].filter((key) => !has(key))).toEqual([])
  })
})

const line = (part: StatusLine['part'], state: StatusLine['state'], over: Partial<StatusLine> = {}): StatusLine => ({ part, state, count: null, minutes: null, at: null, days: null, mode: null, ...over })
const role = (over: Partial<TwoFactorRole>): TwoFactorRole => ({ id: 'r', key: 'planner', name: 'Planner', system: true, requireMfa: false, requireMfaSince: null, lock: null, templateAsks: false, version: 3, holders: [], heldByMe: false, ...over })

describe('the page rules', () => {
  it('never says "all working" while a part is not watched; a failing part first', () => {
    expect(overallOf([line('api', 'ok'), line('scheduled', 'unknown')])).toEqual({ key: 'sec.overall.partly', params: { ok: 1, unknown: 1 } })
    expect(overallOf([line('api', 'ok'), line('drill', 'warning')]).key).toBe('sec.overall.attention')
    expect(overallOf([line('jobs', 'failing'), line('drill', 'warning')]).key).toBe('sec.overall.failing')
    expect(overallOf([line('api', 'ok')]).key).toBe('sec.overall.all')
    const drill = { state: 'due_soon' as const, lastOn: '2026-08-09', lastResult: 'PASSED' as const, daysAgo: 82, dueOn: '2026-11-07', daysLeft: 8 }
    expect(statusWords(line('drill', 'warning'), drill)).toEqual({ key: 'sec.drill.state.dueSoon', params: { ago: 82, left: 8 } })
    expect(statusWords(line('jobs', 'warning', { count: 3, minutes: 12 }), drill)).toEqual({ key: 'sec.status.jobs.late', params: { count: 3, minutes: 12 } })
    // gh-b-24 (V01-P20): an old wait in hours, then days — never "for 57324 minutes".
    expect(statusWords(line('jobs', 'warning', { count: 35, minutes: 150 }), drill)).toEqual({ key: 'sec.status.jobs.lateHours', params: { count: 35, hours: 2 } })
    expect(statusWords(line('jobs', 'warning', { count: 35, minutes: 57324 }), drill)).toEqual({ key: 'sec.status.jobs.lateDays', params: { count: 35, days: 39 } })
    expect(statusWords(line('files', 'ok', { mode: 'FAKE', count: 0 }), drill).key).toBe('sec.status.files.testClean')
    expect(statusWords(line('files', 'warning', { mode: 'LIVE', count: 2 }), drill)).toEqual({ key: 'sec.status.files.live', params: { count: 2 } })
  })

  it('an own server says what is true: no provider keeps its backups; its files are on its disk, not a test (gh-b-6, B14 + B15)', () => {
    const drill = { state: 'none' as const, lastOn: null, lastResult: null, daysAgo: null, dueOn: null, daysLeft: null }
    expect(statusWords(line('backups', 'unknown'), drill)).toEqual({ key: 'sec.status.backups.unknown', params: {} })
    const copy = { state: 'ok', finishedAt: '2026-11-13T22:06:00.000Z', bytes: 1, copies: 1, copiesDone: 1, copiedAt: null } as const
    expect(statusWords(line('backups', 'ok'), drill, true, copy)).toEqual({ key: 'sec.status.backups.ownOk', params: {}, at: copy.finishedAt })
    expect(statusWords(line('backups', 'failing'), drill, true, { ...copy, state: 'copy_late' }).key).toBe('sec.status.backups.ownCopyLate')
    expect(statusWords(line('backups', 'failing'), drill, true, { ...copy, state: 'late', finishedAt: null }).key).toBe('sec.status.backups.ownNever')
    const update = { state: 'DISK', build: '0123456789', runsSince: copy.finishedAt, wanted: 'fedcba9876', free: 8, need: 9 } as const
    expect(statusWords(line('version', 'failing'), drill, true, null, update)).toEqual({ key: 'sec.status.version.DISK', params: { build: '0123456789', wanted: 'fedcba9876', free: 8, need: 9 }, at: copy.finishedAt })
    expect([sizeWords(3_420_000_000, 'it'), sizeWords(310_400_000, 'en')]).toEqual(['3,4 GB', '310 MB'])
    expect(statusWords(line('backups', 'unknown'), drill, true)).toEqual({ key: 'sec.status.backups.own', params: {} })
    expect(statusWords(line('files', 'ok', { mode: 'FAKE', count: 0 }), drill, true)).toEqual({ key: 'sec.status.files.serverClean', params: {} })
    expect(statusWords(line('files', 'warning', { mode: 'FAKE', count: 3 }), drill, true)).toEqual({ key: 'sec.status.files.server', params: { count: 3 } })
    expect(statusWords(line('files', 'ok', { mode: 'LIVE', count: 0 }), drill, true).key).toBe('sec.status.files.liveClean')
    // The room on the server's own disk, in GB.
    expect((['ok', 'warning', 'failing'] as const).map((state) => statusWords(line('space', state, { count: 9, of: 80 }), drill, true))).toEqual(['ok', 'filling', 'full'].map((word) => ({ key: `sec.status.space.${word}`, params: { free: 9, total: 80 } })))
    expect(statusWords(line('files', 'needs'), drill, true).key).toBe('sec.status.files.none')
    const html = (locale: Locale) => render(designScreen as DesignScreen<unknown>, designScreen.cases.find((item) => item.id === 'own-server')!.model, locale)
    const en = html('en')
    for (const said of ['No note of a copy', 'an older script does not', 'Files are kept on this server', 'By this machine']) expect(en).toContain(said)
    for (const untrue of ['Kept by the database provider', 'Continuous recovery', 'Test mode: files stay', 'By the provider']) expect(en).not.toContain(untrue)
    expect(html('it')).toContain('Nessuna nota di una copia')
  })

  it('ticks and bulk actions: only roles that can take the change; held with the reason', () => {
    const roles = [role({ id: 'a' }), role({ id: 'b', requireMfa: true, lock: 'template' }), role({ id: 'c', requireMfa: true }), role({ id: 'd', heldByMe: true })]
    expect(rowHeld(roles[3]!, true)).toBe('sec.tf.held.mine')
    expect(rowHeld(roles[0]!, false)).toBe('sec.tf.held.right')
    expect(changesFor(roles, ['a', 'b', 'c', 'd'], true)).toEqual([{ roleId: 'a', version: 3, requireMfa: true }])
    expect(changesFor(roles, ['a', 'b', 'c'], false)).toEqual([{ roleId: 'c', version: 3, requireMfa: false }])
    expect(bulkHeld(roles, ['b'], true)).toBe('sec.tf.bulk.held.ask')
    expect(bulkHeld(roles, ['b'], false)).toBe('sec.tf.bulk.held.stop')
    expect(canTake(roles[1]!, false)).toBe(false)
    const words = refusalWords({ affected: [], openSessions: 0, refusals: [{ path: 'changes/0', code: 'held', message: 'x' }, { path: 'changes', code: 'lockOut', message: 'y' }] }, [{ roleId: 'a', version: 3, requireMfa: true }], roles)
    expect(words).toEqual([{ key: 'sec.tf.refusal.held', role: 'Planner' }, { key: 'sec.tf.refusal.lockOut', role: null }])
  })

  it('checks a drill as typed, and compares the pasted line with this database before saving', () => {
    const now = new Date('2026-10-30T09:00:00.000Z')
    const form = { ...emptyDrillForm(now), environment: 'una copia locale', backupAt: '2026-10-29T02:00:00.000Z' }
    expect(drillFormErrors(form, now)).toEqual({ restored: 'sec.drill.error.restoredEmpty' })
    const print = Object.fromEntries(DRILL_KEYS.map((key) => [key, 'ab12'.repeat(4)])) as never
    const source = { asOf: form.backupAt, fingerprint: print, line: fingerprintLine(print) }
    expect(drillFormErrors({ ...form, restored: 'NXF1 orders=1' }, now).restored).toBe('sec.drill.error.restored')
    expect(drillFormErrors({ ...form, environment: 'produzione', restored: source.line }, now)).toEqual({ environment: 'sec.drill.error.production' })
    expect(drillFormErrors({ ...form, restored: source.line, drilledOn: '2026-11-02' }, now)).toEqual({ drilledOn: 'sec.drill.error.future' })
    expect(drillPreview({ ...form, restored: source.line }, source)?.result).toBe('PASSED')
    expect(drillPreview({ ...form, restored: source.line.replace(/files=\w+/, 'files=ffffffffffffffff') }, source)?.checks.filter((check) => !check.match).map((check) => check.key)).toEqual(['files'])
    expect(drillPreview({ ...form, restored: source.line }, null)).toBeNull()
  })

  it('ships the page in the navigation, behind security.view', () => {
    expect(OFFICE_PAGES.has('/admin/security')).toBe(true)
    const rows = (permissions: string[]) => officeNavFor((permission) => permissions.includes(permission)).areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.href)))
    expect(rows(['security.view'])).toContain('/admin/security')
    expect(rows(['roles.view'])).not.toContain('/admin/security')
  })
})

function render(screen: DesignScreen<unknown>, model: unknown, locale: Locale): string {
  const View = screen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
}

describe('every design case draws in both languages with no key left on screen', () => {
  it('SCR-166 has every state the design names', () => {
    const ids = designScreen.cases.map((item) => item.id).join(' ')
    for (const state of ['loading', 'error', 'no-permission', 'read-only', 'drill-none', 'drill-failed', 'drill-dialog', 'tf-ask', 'tf-lockout', 'tf-step-up', 'attention', 'attention-error']) expect(ids).toContain(state)
  })
  const added = (screen: DesignScreen<unknown>, prefix: RegExp) => ({ ...screen, cases: screen.cases.filter((item) => prefix.test(item.id)) }) as DesignScreen<unknown>
  for (const screen of [designScreen as DesignScreen<unknown>, added(rolesScreen as DesignScreen<unknown>, /two-factor|role-rules/)]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        expect(screen.cases.length).toBeGreaterThan(3)
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(500)
          expect(html.match(LEFT_KEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }

  it('the role record says why a ready-made role keeps two-factor, and the security page why a box is held', () => {
    const drawn = render(rolesScreen as DesignScreen<unknown>, rolesScreen.cases.find((item) => item.id === 'role-two-factor-fixed')!.model, 'en')
    expect(drawn).toContain('The ready-made role always asks for it')
    const security = render(designScreen as DesignScreen<unknown>, designScreen.cases.find((item) => item.id === 'error')!.model, 'en')
    expect(security).toContain('Status not available')
    expect(security).not.toContain('Every part is working')
  })
})

/** One cell as the grid would draw it: its renderer with the row (and the column's renderer params, as AG passes them: the shared
    button column's buttons, N12), or the text its value getter gives. */
function cellNode<T>(column: ColDef<T>, row: T): ReactNode {
  const renderer = column.cellRenderer
  const params = (column.cellRendererParams ?? {}) as Record<string, unknown>
  if (renderer && typeof renderer !== 'string') return createElement(renderer as ComponentType<Record<string, unknown>>, { ...params, data: row, value: undefined })
  const value = typeof column.valueGetter === 'function' ? column.valueGetter({ data: row } as never) : undefined
  return value === null || value === undefined ? '' : String(value)
}

describe('the lists’ cells, drawn alone', () => {
  const drill: Drill = { id: 'd', drilledOn: '2026-10-29', environment: 'staging', backupAt: '2026-10-29T02:00:00.000Z', result: 'FAILED', durationMinutes: 12, notes: null, checks: [{ key: 'orders', source: 'a', restored: 'b', match: false }], evidenceFileId: null, performedBy: { id: 'u', name: 'Anna Esempio' }, createdAt: '2026-10-29T16:00:00.000Z' }
  const item: AttentionItem = { kind: 'tabletUnseen', subject: 'Taglio 2', state: null, since: '2026-10-26T15:40:00.000Z', count: null, days: 3, href: '/admin/devices/x', severity: 'warning' }
  for (const locale of LOCALES) {
    it(`in ${locale}`, () => {
      const t = createTranslator(locale, words(locale))
      const words2 = { name: (value: { key: string; name: string }) => value.name }
      const nodes: ReactNode[] = [
        ...twoFactorColumns({ t, locale, prefix: '/w/DEMO', words: words2 }).map((column) => cellNode(column, role({ holders: [{ userId: 'u', name: 'Marco Prova', twoFactor: false }], lock: 'template' }))),
        ...drillColumns({ t, locale }).map((column) => cellNode(column, drill)),
        ...attentionColumns({ t, locale, prefix: '/w/DEMO' }).map((column) => cellNode(column, item)),
      ]
      const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', NAMESPACE]) }, ...nodes))
      expect(html.match(LEFT_KEY)?.[0] ?? null).toBeNull()
      expect(html).toContain('Marco Prova')
      expect(html).toContain('Taglio 2')
      for (const kind of ATTENTION_KINDS) expect(attentionWords({ ...item, kind, state: kind === 'drill' ? 'overdue' : null, count: 2 }, t, locale)).not.toMatch(LEFT_KEY)
    })
  }
})

// ── B-W2b-F56 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The Owner's test server found a link of this page to /w/SCA/admin/admin/connections (404): every address the page builds
// must be a route of the app (a page.tsx under src/app, a [param] folder standing for any one segment), and every
// `#section` link a section the page draws.
describe('every link Security & health builds resolves to a route', () => {
  const PREFIX = '/w/DEMO'
  const APP = fileURLToPath(new URL('../../../app', import.meta.url))
  const ROUTES: string[] = []
  const walk = (dir: string, address: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      // A route group `(office)` adds no segment; the design index exists only under `next dev` (page.design.tsx).
      if (entry.isDirectory()) walk(join(dir, entry.name), /^\(.*\)$/.test(entry.name) ? address : `${address}/${entry.name}`)
      else if (entry.name === 'page.tsx') ROUTES.push(address || '/')
    }
  }
  walk(APP, '')
  const PATTERNS = ROUTES.map((route) => ({ route, pattern: new RegExp(`^${route.replace(/\[[^\]/]+\]/g, '[^/]+')}$`) }))
  const unescape = (href: string) => href.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  const hrefsOf = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((match) => unescape(match[1]!))
  const external = (href: string) => /^(https?:|mailto:|tel:)/.test(href)
  /** The route an address opens (query and section dropped), or null. */
  const routeOf = (href: string): string | null => PATTERNS.find((entry) => entry.pattern.test(href.split(/[?#]/)[0]!))?.route ?? null
  const idsOf = (html: string): string[] => [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!)
  // The page draws the Jobs and integrations card in its place (SecurityPage passes it as `jobs`; SCR-601 draws it alone).
  const JOBS = render(jobsScreen as DesignScreen<unknown>, jobsScreen.cases[0]!.model, 'en')
  const sectionsOf = (html: string): Set<string> => new Set([...idsOf(html), ...idsOf(JOBS)])
  const check = (html: string, where: string) => {
    const sections = sectionsOf(html)
    const hrefs = hrefsOf(html).filter((href) => !external(href))
    for (const href of hrefs) {
      if (href.startsWith('#')) expect(sections.has(href.slice(1)), `${where}: ${href}`).toBe(true)
      else expect(routeOf(href), `${where}: ${href}`).not.toBeNull()
    }
    return hrefs.length
  }

  it('reads the app\'s routes', () => {
    expect(ROUTES).toContain('/w/[company]/admin/connections')
    expect(ROUTES).toContain('/w/[company]/admin/security')
    expect(routeOf(`${PREFIX}/admin/admin/connections`)).toBeNull()
  })

  it('the status lines link to an Admin page or a section of this page', () => {
    const security = render(designScreen as DesignScreen<unknown>, designScreen.cases[0]!.model, 'en')
    for (const [part, link] of Object.entries(STATUS_LINKS)) {
      if (link!.startsWith('#')) expect(sectionsOf(security).has(link!.slice(1)), `${part} → ${link}`).toBe(true)
      else expect(routeOf(adminHref(PREFIX, link!)), `${part} → ${adminHref(PREFIX, link!)}`).not.toBeNull()
    }
    expect(routeOf(adminHref(PREFIX, STATUS_LINKS.files!))).toBe('/w/[company]/admin/connections')
  })

  it('every case of SCR-166 and of its Jobs card draws only addresses that open a route, and sections that are on it', () => {
    let seen = 0
    for (const item of designScreen.cases) seen += check(render(designScreen as DesignScreen<unknown>, item.model, 'en'), `SCR-166/${item.id}`)
    for (const item of jobsScreen.cases) seen += check(render(jobsScreen as DesignScreen<unknown>, item.model, 'en'), `SCR-601/${item.id}`)
    expect(seen).toBeGreaterThan(0)
  })

  it('the lists’ cells: a role opens its record, each kind of attention its page (the addresses the API builds)', () => {
    const t = createTranslator('en', words('en'))
    const holders = { name: (value: { key: string; name: string }) => value.name }
    // The addresses platform/admin/security/attention.ts builds, one per kind.
    const built: Record<(typeof ATTENTION_KINDS)[number], string> = {
      integrationFailing: '/admin/connections/0190f0e2-6060-7000-8000-000000000001',
      mailDomain: '/admin/connections?view=technician#mail',
      tabletUnseen: '/admin/devices/0190f0e2-6161-7000-8000-000000000002',
      drill: '/admin/security#backups',
      jobsFailed: '/admin/security#status',
      diskFull: '/admin/security#status',
      twoFactorMissing: '/admin/security#sign-in',
      moneyFurther: '/admin/users/0190f0e2-6262-7000-8000-000000000003?tab=roles',
    }
    const nodes: ReactNode[] = [
      ...twoFactorColumns({ t, locale: 'en', prefix: PREFIX, words: holders }).map((column) => cellNode(column, role({ id: 'r1' }))),
      ...ATTENTION_KINDS.flatMap((kind) => attentionColumns({ t, locale: 'en', prefix: PREFIX }).map((column) => cellNode(column, { kind, subject: 'Made-up', state: null, since: null, count: 1, days: 1, href: built[kind], severity: 'warning' } satisfies AttentionItem))),
    ]
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', NAMESPACE]) }, ...nodes))
    const hrefs = hrefsOf(html)
    expect(hrefs).toContain(`${PREFIX}/admin/roles/r1?tab=rules`)
    for (const kind of ATTENTION_KINDS) expect(hrefs, kind).toContain(`${PREFIX}${built[kind]}`)
    for (const href of hrefs) expect(routeOf(href), href).not.toBeNull()
    // The sections the attention links name are drawn by this page.
    const security = sectionsOf(render(designScreen as DesignScreen<unknown>, designScreen.cases[0]!.model, 'en'))
    for (const address of Object.values(built).filter((entry) => entry.startsWith('/admin/security#'))) expect(security.has(address.split('#')[1]!), address).toBe(true)
  })
})
// ── end B-W2b-F56 ─────────────────────────────────────────────────────────────────────────────────────────────────────

// ── F-CP-145 (customer page plan O3, the money wall; design 11-money §4.4) ─────────────────────────────────────────────────────
// "Who sees prices" on Admin › Security: the rows (each role with the money it sees, its reach, since / until, two-factor), the outside
// accountants until their end of access, the footer; read only by a person who sees prices — as Administrator / as Sales worker no
// card and no call (the API answers 403 to them anyway).
describe('Who sees prices (F-CP-145)', () => {
  const role = PRICE_HOLDERS.people[2]!.roles[0]!

  it('is read only by a person who sees prices and may see users: never by an Administrator or a Sales worker', () => {
    expect(securityCan(new Set(['security.view', 'users.view', 'money.price'])).prices).toBe(true)
    expect(securityCan(new Set(['security.view', 'users.view'])).prices).toBe(false)
    expect(securityCan(new Set(['security.view', 'money.price'])).prices).toBe(false)
    // The ready-made roles' permissions never carry a grain: an Administrator and a Sales worker hold no money.price.
    for (const key of ['admin', 'sales'] as const) expect(securityCan(new Set(rolePermissions(key))).prices, key).toBe(false)
  })

  it('says each role\'s money, reach and dates in words', () => {
    expect(grainsShown({ grains: ['margin', 'price', 'unknown'] })).toEqual(['price', 'margin'])
    expect(reachWords({ allCustomers: true, customers: 0, allCompanies: true, companies: 0 })).toEqual([{ key: 'sec.priceHolders.reach.all' }])
    expect(reachWords(role)).toEqual([
      { key: 'sec.priceHolders.reach.some', params: { count: 3 } },
      { key: 'sec.priceHolders.reach.companies', params: { count: 1 } },
    ])
    expect(priceHolderCount(PRICE_HOLDERS)).toBe(5)
    expect(withoutTwoFactorOf(PRICE_HOLDERS).map((person) => person.name)).toEqual(['Paolo Fittizio', 'Sofia Prova'])
    expect(MAKE_PRICE_ROLE).toBe('/roles?new=finance')
  })

  it('draws the rows, the guests until their end, the rule and the footer; the link opens New role on Finance', () => {
    const drawn = render(designScreen as DesignScreen<unknown>, designScreen.cases.find((item) => item.id === 'prices')!.model, 'en')
    expect(drawn).toContain('Who sees prices')
    expect(drawn).toContain('Only the Owner gives a role that sees prices.')
    expect(drawn).toContain('Only you and the people listed here see our prices.')
    expect(drawn).toContain('Lucia Demo')
    expect(drawn).toContain('3 customers')
    expect(drawn).toContain('Not set up yet')
    expect(drawn).toContain('Invited')
    expect(drawn).toContain('Studio Contabile Esempio')
    expect(drawn).toContain('Until ')
    expect(drawn).toContain('/w/DEMO/admin/roles?new=finance')
    const held = render(designScreen as DesignScreen<unknown>, designScreen.cases.find((item) => item.id === 'prices-no-guests')!.model, 'en')
    expect(held).toContain('No outside accountant sees our prices.')
    expect(held).not.toContain('/w/DEMO/admin/roles?new=finance')
  })

  it('as Administrator / as Sales worker: no card at all (no price grain, no call)', () => {
    for (const id of ['prices-as-admin', 'normal']) {
      const drawn = render(designScreen as DesignScreen<unknown>, designScreen.cases.find((item) => item.id === id)!.model, 'en')
      expect(drawn, id).not.toContain('Who sees prices')
      expect(drawn, id).not.toContain('Only you and the people listed here see our prices.')
    }
  })

  it('has the states the design names, in it too', () => {
    const ids = designScreen.cases.map((item) => item.id)
    for (const state of ['prices', 'prices-loading', 'prices-error', 'prices-no-guests', 'prices-as-admin']) expect(ids).toContain(state)
    const italian = render(designScreen as DesignScreen<unknown>, designScreen.cases.find((item) => item.id === 'prices')!.model, 'it')
    expect(italian).toContain('Chi vede i prezzi')
    expect(italian).toContain('Solo il titolare dà un ruolo che vede i prezzi.')
  })
})
// ── end F-CP-145 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
