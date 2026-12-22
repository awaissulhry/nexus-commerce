import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { CATALOGUE, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { designScreen as officeScreen } from '../../shell/office/fixtures'
import { OfficeShellView } from '../../shell/office/view/OfficeShellView'
import { designScreen as portalScreen } from '../../portal/shell/fixtures'
import { officeMoneyEye, portalMoneyEye } from './eye'

/**
 * N18 — who gets the eye (the Owner's pick 1A, 2026-12-17: everyone who sees ANY amount) and where it is drawn: the office for a
 * session with any money grain, the portal for a person with `money.price`; never the floor, never a link page.
 */

/** An office session's permissions as the API grants them: the template's own and its grains as `money.<grain>`. */
const sessionOf = (key: string): string[] => {
  const template = templateOf(key)
  if (!template) throw new Error(`no template ${key}`)
  return [...template.permissions, ...template.grains.map(grainPermission)]
}
const officeBar = (moneyEye: boolean, id = 'owner', locale: 'en' | 'it' = 'en') => {
  const model = { ...officeScreen.cases.find((entry) => entry.id === id)!.model, moneyEye }
  const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(OfficeShellView, { model })))
  return html.slice(html.indexOf('<header'), html.indexOf('</header>'))
}
const portalBar = (id: string, locale: 'en' | 'it' = 'en') => {
  const entry = portalScreen.cases.find((item) => item.id === id)!
  const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(portalScreen.view, { model: entry.model })))
  return html.slice(html.indexOf('<header'), html.indexOf('</header>'))
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : []
  })

describe('N18 — who gets the eye', () => {
  it('office: any money grain (price, cost, margin, wages or pay) — the Owner, Finance, the Buyer (costs only); not a role with none', () => {
    expect(officeMoneyEye(sessionOf('owner'))).toBe(true)
    expect(officeMoneyEye(sessionOf('finance'))).toBe(true)
    expect(officeMoneyEye(sessionOf('buyer'))).toBe(true) // costs only: still amounts on the screen (pick 1A)
    expect(officeMoneyEye(sessionOf('sales'))).toBe(false)
    for (const grain of ['price', 'cost', 'margin', 'wages', 'pay'] as const) expect(officeMoneyEye(['home.view', `money.${grain}`]), grain).toBe(true)
    expect(officeMoneyEye(['home.view', 'sales.orders.view'])).toBe(false)
  })

  it('portal: money.price, the portal\'s only money grain (empty before the terms and in the office\'s preview)', () => {
    expect(portalMoneyEye(new Set(['portal.home.view', 'money.price']))).toBe(true)
    expect(portalMoneyEye(new Set(['portal.home.view', 'threads.read']))).toBe(false)
    expect(portalMoneyEye(new Set())).toBe(false)
  })
})

describe('N18 — the eye button', () => {
  it('office: shown for a person with a money grain — a real button, "Hide amounts" with the open eye, not pressed; none without', () => {
    const bar = officeBar(true)
    expect(bar).toMatch(/<button type="button" aria-label="Hide amounts" aria-pressed="false" class="nds-tbtn fw-topbar-money"><svg[^>]*lucide-eye[" ]/)
    expect(officeBar(true, 'owner', 'it')).toContain('aria-label="Nascondi gli importi"')
    expect(officeBar(false)).not.toContain('fw-topbar-money')
    expect(officeBar(false)).not.toContain('Hide amounts')
  })

  it('office: a window page has it too (beside the theme button); the live office mounts the ONE mask for whoever gets the eye', () => {
    expect(officeBar(true, 'window')).toContain('fw-topbar-money')
    expect(officeBar(false, 'window')).not.toContain('fw-topbar-money')
    const shell = read('../../shell/office/OfficeShell.tsx')
    expect(shell).toContain('const moneyEye = useMemo(() => officeMoneyEye(session.permissions), [session.permissions])')
    expect(shell).toContain('{moneyEye && <MoneyMask person={personKey} />}')
    expect(shell).toContain('moneyEye, // N18')
  })

  it('portal: shown for a customer\'s buyer (money.price), not for a supplier, a workshop or the office\'s preview; the live frame decides by money.price', () => {
    expect(portalBar('customer')).toMatch(/<button type="button" aria-label="Hide amounts" aria-pressed="false" class="nds-tbtn lg fw-ptop-money">/)
    expect(portalBar('customer', 'it')).toContain('aria-label="Nascondi gli importi"')
    for (const id of ['supplier', 'workshop', 'preview']) expect(portalBar(id), id).not.toContain('fw-ptop-money')
    const shell = read('../../portal/shell/PortalShell.tsx')
    expect(shell).toContain('const moneyEye = portalMoneyEye(can)')
    expect(shell).toContain('{moneyEye && <MoneyMask person={me.user.id} />}')
  })

  it('never on the floor or a link page: nothing there reads the eye', () => {
    for (const dir of ['floor', 'links', 'shell/links', 'app/(floor)', 'app/(links)']) {
      for (const file of sources(join(SRC, dir))) expect(readFileSync(file, 'utf8'), file).not.toMatch(/money-privacy/)
    }
  })

  it('its words in English and Italian, for both doors (office: shell, portal: portal)', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['topbar.money.hide', 'topbar.money.tip']) expect(CATALOGUE[locale].shell![key], `${locale} shell ${key}`).toBeTruthy()
      for (const key of ['top.money.hide', 'top.money.tip']) expect(CATALOGUE[locale].portal![key], `${locale} portal ${key}`).toBeTruthy()
    }
    expect(CATALOGUE.it.shell!['topbar.money.hide']).toBe('Nascondi gli importi')
  })

  it('ONE name for the toggle (it never changes when pressed): pressed = the amounts are hidden', () => {
    const office = readFileSync(new URL('../../shell/office/view/OfficeShellView.tsx', import.meta.url), 'utf8')
    const portal = readFileSync(new URL('../../portal/shell/view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(office).toContain("label={t('topbar.money.hide')}")
    expect(portal).toContain("label={t('top.money.hide')}")
    expect(office).toContain('active={money.hidden}')
    expect(portal).toContain('active={money.hidden}')
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale].shell!['topbar.money.show']).toBeUndefined()
      expect(CATALOGUE[locale].portal!['top.money.show']).toBeUndefined()
    }
  })
})
