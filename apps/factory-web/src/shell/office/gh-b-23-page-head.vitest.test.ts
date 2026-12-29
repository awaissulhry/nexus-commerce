import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Locale } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { permissionCheck } from '../../lib/session/session'
import { rolePermissions } from '../design-data'
import { OFFICE_NAV, officeEntryHref, officeEntryOf, officeNavFor, officePageHead, REFUSED_AREA_PARAM } from '../nav/office-nav'
import { designScreen } from './fixtures'
import { OfficeShellView, type OfficeShellViewModel } from './view/OfficeShellView'

/**
 * gh-b-23 (glitch hunt 2026-12-07, S2 visual review VS10, rows V01-P02/P04/P05, V02-P06/P11, V03-P21/P27, V04-P01/P13, V05-P01):
 * a page outside the person's menu opened with no title bar (the planner on Admin › Companies & sites: no Admin area on his rail),
 * with the AREA as its title ("Admin", "Sales", "Today"), and an area's own address that opened none of its pages landed on Today
 * in silence. Now the page names itself from the whole manifest, its band holds the person's own pages of that area or the title
 * alone, and the landing says "You cannot see <area>".
 */

const nav = (role: Parameters<typeof rolePermissions>[0]) => officeNavFor(permissionCheck(rolePermissions(role)))
const base = designScreen.cases.find((entry) => entry.id === 'owner')!.model

function draw(model: OfficeShellViewModel, locale: Locale = 'en'): string {
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(OfficeShellView, { model })))
}
const at = (role: Parameters<typeof rolePermissions>[0], path: string, extra: Partial<OfficeShellViewModel> = {}): OfficeShellViewModel => ({
  ...base,
  nav: nav(role),
  path,
  switcher: { ...base.switcher, path },
  catalogue: OFFICE_NAV,
  ...extra,
})
const band = (html: string) => html.slice(html.indexOf('fw-office-page'), html.indexOf('id="main-content"'))
const main = (html: string) => html.slice(html.indexOf('id="main-content"'))

describe('VS10 — a page names itself even when the person\'s menu does not show it (office-nav officePageHead)', () => {
  it('the safety officer (no Admin area): Companies & sites by its own name, the title ALONE (no pages button that opens nothing)', () => {
    expect(nav('safety_officer').areas.some((area) => area.id === 'admin')).toBe(false)
    const head = officePageHead(nav('safety_officer'), OFFICE_NAV, '/admin/companies')
    expect(head).toEqual({ title: 'shell:nav.admin.companies', area: null })
    const html = band(draw(at('safety_officer', '/admin/companies')))
    expect(html).toContain('fw-office-subheader fw-office-band')
    expect(html).toContain('Companies &amp; sites')
    expect(html).not.toContain('nds-workspace-subheader-toggle')
  })

  it('Sales (an Admin area without Companies & sites): the page\'s name, never "Admin"; the button keeps Sales\' own Admin rows', () => {
    const own = nav('sales')
    const admin = own.areas.find((area) => area.id === 'admin')
    expect(admin).toBeTruthy()
    const head = officePageHead(own, OFFICE_NAV, '/admin/companies')
    expect(head?.title).toBe('shell:nav.admin.companies')
    expect(head?.area?.id).toBe('admin')
    expect(head?.area?.sections?.flatMap((section) => section.items.map((item) => item.id))).not.toContain('admin-companies')
    const html = band(draw(at('sales', '/admin/companies')))
    expect(html).toContain('<h1')
    expect(html).toMatch(/<h1[^>]*>[^<]*Companies &amp; sites/)
    expect(html).toContain('nds-workspace-subheader-toggle')
  })

  it('the planner on Quotes and Mail to sort: "Quotes" and "Mail to sort", not "Sales" and "Today"', () => {
    expect(officePageHead(nav('planner'), OFFICE_NAV, '/sales/quotes')?.title).toBe('shell:nav.sales.quotes')
    expect(officePageHead(nav('planner'), OFFICE_NAV, '/home/mail-to-sort')?.title).toBe('shell:nav.home.mailToSort')
    expect(band(draw(at('planner', '/home/mail-to-sort')))).toMatch(/<h1[^>]*>[^<]*Mail to sort/)
  })

  it('a page of the person\'s own menu is as before (their crumbs and area); an address in no manifest has no head', () => {
    const owner = officeNavFor(permissionCheck(rolePermissions('owner')))
    const head = officePageHead(owner, OFFICE_NAV, '/admin/companies')
    expect(head?.title).toBe('shell:nav.admin.companies')
    expect(head?.area?.sections?.flatMap((section) => section.items.map((item) => item.id))).toContain('admin-companies')
    expect(officePageHead(owner, null, '/admin/companies')).toEqual(head)
    expect(officePageHead(owner, OFFICE_NAV, '/no/such/page')).toBeNull()
    // Without the whole manifest (a design case): only the person's own, as before.
    expect(officePageHead(nav('safety_officer'), null, '/admin/companies')).toBeNull()
  })

  it('a window page outside the person\'s menu names itself in the window bar too (the shell\'s one `here`)', () => {
    const view = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('officePageHead(places, catalogue, model.path)')
    expect(view).toContain("const here = head?.title ?? ''")
    expect(view).toContain('<h1 className="fw-window-title">{here}</h1>')
  })
})

describe('VS10 — an area\'s own address that opens none of its pages says so (office-nav officeEntryOf)', () => {
  it('the safety officer opening /admin: their first page, with ?refused=<area>; the owner: the area\'s first page', () => {
    const admin = officeEntryOf(nav('safety_officer'), { areaId: 'admin' })
    expect(admin.refused).toBe('admin')
    expect(admin.href.startsWith('/admin')).toBe(false)
    expect(officeEntryHref(admin)).toBe(`${admin.href}?${REFUSED_AREA_PARAM}=admin`)
    expect(officeEntryOf(nav('owner'), { areaId: 'admin' })).toEqual({ href: '/admin', refused: null })
    expect(officeEntryOf(nav('owner'), { areaId: 'people' }).refused).toBeNull()
  })

  it('never for Today (the brand link and a new session go there) nor the company\'s entry; a term already there is kept', () => {
    expect(officeEntryOf(officeNavFor(permissionCheck([])), { areaId: 'home' }).refused).toBeNull()
    expect(officeEntryOf(nav('planner')).refused).toBeNull()
    expect(officeEntryHref({ href: '/me?tab=a', refused: 'admin' })).toBe('/me?tab=a&refused=admin')
    expect(officeEntryHref({ href: '/home/today', refused: null })).toBe('/home/today')
  })

  it('the landing page says "You cannot see <area>" once, in en and it, with Dismiss; nothing without the term or for an unknown area', () => {
    const shown = main(draw(at('planner', '/home/today', { refusedArea: 'admin' })))
    expect(shown).toContain('You cannot see Admin')
    expect(shown).toContain(CATALOGUE.en.shell!['refusedArea.body']!.replace(/'/g, '&#x27;'))
    const italian = main(draw(at('planner', '/home/today', { refusedArea: 'admin' }), 'it'))
    expect(italian).toContain(CATALOGUE.it.shell!['refusedArea.title']!.replace('{area}', CATALOGUE.it.shell!['nav.admin.area']!))
    expect(main(draw(at('planner', '/home/today')))).not.toContain('fw-office-refused')
    expect(main(draw(at('planner', '/home/today', { refusedArea: 'nowhere' })))).not.toContain('fw-office-refused')
  })

  it('the server entries send the term; the live shell reads it and Dismiss drops only it', () => {
    // The entry's redirect and the sign-in ask one rule where a person begins.
    expect(readFileSync(new URL('./office-entry.ts', import.meta.url), 'utf8')).toContain('redirect(officeStart(load.session, (await cookies()).get(SCOPE_COOKIE)?.value, code, areaId))')
    expect(readFileSync(new URL('./office-start.ts', import.meta.url), 'utf8')).toContain('${prefix}${officeEntryHref(officeEntryOf(nav, { areaId, doors: areaDoorsOf(can) }))}`')
    const admin = readFileSync(new URL('../../app/(office)/w/[company]/admin/page.tsx', import.meta.url), 'utf8')
    expect(admin).toContain("const target = officeEntryOf(officeNavFor(permissionCheck(load.session.permissions)), { areaId: 'admin' })")
    expect(admin).toContain('${officeEntryHref(target)}')
    const shell = readFileSync(new URL('./OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('catalogue: OFFICE_NAV, // gh-b-23 (VS10)')
    expect(shell).toContain('refusedArea: search.get(REFUSED_AREA_PARAM), // gh-b-23 (VS10)')
    expect(shell).toContain('rest.delete(REFUSED_AREA_PARAM)')
  })
})
