import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../lib/record-thread/parts/testing'
import { DispatchPrintView } from './production/dispatch/print/view/DispatchPrintView'
import { designScreen as shippingScreen } from './warehouse/shipping/fixtures'
import { ShippingSettingsView } from './warehouse/shipping/view/ShippingSettingsView'

/**
 * owr-gh-s2-held-reads (glitch hunt 2026-12-07, BASE sweep P3, wave 3; sweep-pages-recheck.tsv): three office pages sent reads the
 * person's role may not make — each a 403 in the console, behind the page's honest "No permission". The fix shape is BUILD-A's
 * owr-a-gh10: a page held for the role says so at once and sends NO read.
 *   Finance › Invoices (a planner): /invoicing/invoices (list + 4 tiles), /invoicing/deferred, /invoicing/shipped-not-invoiced,
 *     /invoicing/e-invoicing/settings (the test-mode banner, also on an invoice and in Finance settings) — invoices.view
 *   Production › Dispatch › Print (sales): /production/dispatch/board, the paper — production.dispatch.view
 *   Warehouse › Carriers & shipping (a planner, sales): /shipping/settings (+ the carrier accounts) — shipping.settings.view
 * There is no DOM in these tests (environment node): the guards are pinned in the source, the held pages are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The body of `const <name> = useCallback(…` up to its dependency list. */
const callbackOf = (text: string, name: string): string => {
  const start = text.indexOf(`const ${name} = useCallback(`)
  expect(start, name).toBeGreaterThan(-1)
  return text.slice(start, text.indexOf('\n  }, [', start) > -1 ? text.indexOf('\n  }, [', start) : text.indexOf('\n    [', start))
}
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree)

describe('owr-gh-s2-held-reads — Warehouse › Carriers & shipping without shipping.settings.view', () => {
  const page = source('./warehouse/shipping/ShippingSettingsPage.tsx')

  it('the page starts held (the design\'s own no-permission case) and asks for no settings and no accounts', () => {
    expect(page).toContain("useState<ShippingSettingsViewModel['sites']>(can.view ? { status: 'loading' } : NOT_YOURS)")
    expect(page).toContain("const NOT_YOURS: ShippingSettingsViewModel['sites'] = { status: 'error', problem: 'read.problem.forbidden' }")
    expect(page).toContain('useState<Part<CarrierAccount[]> | null>(can.view && can.accounts ? LOADING : null)')
    expect(callbackOf(page, 'loadSites')).toMatch(/async \(\) => \{\n {4}if \(!can\.view\) \{\n {6}setSites\(NOT_YOURS\)\n {6}return null/)
    expect(callbackOf(page, 'loadAccounts')).toMatch(/\(\) => \{\n {4}if \(!can\.view \|\| !can\.accounts\) return/)
    const noPermission = shippingScreen.cases.find((item) => item.id === 'no-permission')!.model.model
    expect(noPermission.sites).toEqual({ status: 'error', problem: 'read.problem.forbidden' })
  })

  it('the held page says it in both languages, with no Retry (a retry would ask again for a 403)', () => {
    const model = shippingScreen.cases.find((item) => item.id === 'no-permission')!.model.model
    const en = render(createElement(ShippingSettingsView, { model }))
    expect(en).toContain('You cannot see the shipping settings')
    expect(en).not.toContain('<button')
    expect(render(createElement(ShippingSettingsView, { model }), 'it')).toContain(String(at(words('it', 'shipping-setup'), 'read.forbidden.title')))
  })
})

describe('owr-gh-s2-held-reads — Production › Dispatch › Print without production.dispatch.view', () => {
  const page = source('./production/dispatch/print/DispatchPrint.tsx')

  it('the page starts held and its one read effect asks nothing (no board, no paper)', () => {
    expect(page).toContain('const may = dispatchCanOf(session.permissions).view')
    expect(page).toContain("useState<DispatchPrintModel>(may ? { papers: null, problem: null } : { papers: null, problem: 'error.forbidden' })")
    expect(page).toMatch(/useEffect\(\(\) => \{\n {4}if \(!may\) return\n {4}let live = true/)
    expect(page.match(/useEffect\(/g)).toHaveLength(1)
  })

  it('the held page says "no permission" at once, in both languages, and never "loading"', () => {
    // owr-gh-s2-visual (V11-P11): the words are now the board's own no-permission screen (noPermission), not the red error.forbidden.
    const en = render(createElement(DispatchPrintView, { model: { papers: null, problem: 'error.forbidden' } }))
    expect(en).toContain(String(at(words('en', 'dispatch'), 'noPermission.title')))
    expect(en).not.toContain('fw-dp-muted')
    expect(render(createElement(DispatchPrintView, { model: { papers: null, problem: 'error.forbidden' } }), 'it')).toContain(String(at(words('it', 'dispatch'), 'noPermission.title')))
  })
})

describe('owr-gh-s2-held-reads — Finance › Invoices without invoices.view', () => {
  const page = source('./finance/invoices/list/InvoicesPage.tsx')
  const banner = source('./finance/invoices/test-mode/TestModeBanner.tsx')

  it('the list and the shipped goods start held; the list, the tiles, the shipped goods, the deferred invoices and a return\'s credit notes are never asked', () => {
    expect(page).toContain('const mayRead = can.viewInvoices')
    expect(page).toContain("const NOT_YOURS = 'problem.read.forbidden'")
    expect(page).toContain("useState<InvoicesListModel['list']>({ items: null, more: false, problem: mayRead ? null : NOT_YOURS })")
    expect(page).toContain("useState<InvoicesListModel['queue']>({ value: null, problem: mayRead ? null : NOT_YOURS })")
    for (const name of ['readTiles', 'readQueue', 'load']) expect(callbackOf(page, name), name).toMatch(/async \(\) => \{\n {4}if \(!mayRead\) return\n/)
    expect(page).toMatch(/async \(id: string\) => \{\n {6}if \(!mayRead\) \{\n {8}setReturnCredit\(\{ value: null, problem: NOT_YOURS \}\)\n {8}return/)
    expect(page).toMatch(/useEffect\(\(\) => \{\n {4}if \(!mayRead\) return\n {4}setList\(\{ items: null, more: false, problem: null \}\)\n {4}void load\(\)/)
  })

  it('the test-mode banner (Invoices, an invoice, Finance settings) asks for the e-invoicing settings only with invoices.view', () => {
    expect(banner).toContain("const may = useOfficeSession().permissions.includes('invoices.view')")
    expect(callbackOf(banner, 'read')).toMatch(/async \(\) => \{\n {4}if \(!may\) return\n/)
  })

  it('the held list and shipped goods offer no Retry (it would ask again for a 403)', () => {
    const view = source('./finance/invoices/list/view/InvoicesListView.tsx')
    expect(view).toContain("const NOT_YOURS = 'problem.read.forbidden'")
    expect(view).toContain('action={model.list.problem === NOT_YOURS ? undefined : <Button')
    expect(view).toContain('action={model.queue.problem === NOT_YOURS ? undefined : <Button')
  })

  it('the held words exist in both languages (finance problem.read.forbidden)', () => {
    for (const lang of ['en', 'it'] as const) expect(at(words(lang, 'finance'), 'problem.read.forbidden'), lang).toBeTruthy()
  })
})
