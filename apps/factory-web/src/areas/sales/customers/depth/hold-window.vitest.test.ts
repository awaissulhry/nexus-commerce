import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { ALL_CAN, COMPANIES, NO_HOLDS } from './_demo/fixtures'
import { holdCompanyChoice, HOLD_WHY_MAX, NS, PLACED_REASON, type HoldDialog } from './model'
import { HoldDialogView, type HoldCardModel } from './view/HoldCard'

/**
 * owr-s2-20 (the Owner, 2026-11-30 "One hold": the customer's menu item opens the SAME Hold as the Terms tab; the separate Block goes;
 * prototype rec.js:476-479 `ohold`) — the ONE hold window (HoldDialogView) with the design's face, mounted once per record. Written, not
 * run during the build (Owner rule); its own file because the DS Modal is drawn in place here (a stand-in), which the other depth tests
 * must not get.
 */

// The DS Modal opens only in a browser (after hydration, in a portal): here it draws in place — its title, its line under the title, its
// body and its foot, in that order — so the window itself is checked.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer, size }: { open: boolean; title?: ReactNode; subtitle?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: string }) =>
    open
      ? createElement(
          'section',
          { role: 'dialog', 'data-size': size ?? 'sm' },
          createElement('h2', null, title),
          subtitle != null ? createElement('div', { className: 'sub' }, subtitle) : null,
          createElement('div', { className: 'body' }, children),
          footer != null ? createElement('div', { className: 'foot' }, footer) : null,
        )
      : null
  return { ...actual, Modal }
})

describe('owr-s2-20 — the ONE hold window: "Put <name> on hold?", the design\'s face, mounted once per record', () => {
  const COMPANY_ONE = [COMPANIES[0]!]
  const dialogOf = (words: string, companyId: string | null = COMPANIES[0]!.id): HoldDialog => ({ kind: 'place', draft: { companyId, words }, busy: false, failed: null, tried: false })
  const modelOf = (over: Partial<HoldCardModel> = {}): HoldCardModel => ({ read: { status: 'ready', value: NO_HOLDS }, can: ALL_CAN, status: 'ACTIVE', prefix: '/w/DEMO', dialog: dialogOf(''), companies: COMPANIES, party: { name: 'Moda Demo', code: 'MODA-DEMO', companyId: null }, ...over })
  const draw = (model: HoldCardModel, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', NS]) }, createElement(HoldDialogView, { model })))
  const source = (path: string) => readFileSync(join(__dirname, path), 'utf8')

  it('the design\'s parts in order: "Put <name> on hold?" · "<code> · for new orders" · ONE paragraph · Why (if you want) · Cancel · Put on hold', () => {
    const html = draw(modelOf({ companies: COMPANY_ONE }))
    const at = ['Put Moda Demo on hold?', 'MODA-DEMO · for new orders', 'The office starts no new order for Moda Demo', 'Why (if you want)', 'Cancel', 'Put on hold'].map((part) => html.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).toContain('placeholder="For example: an invoice is open"')
    expect(html.toLowerCase()).toContain('maxlength="200"')
    expect(html).not.toContain('<textarea') // ONE line, not a box
    expect(html).not.toMatch(/Pick a reason|Reason<|Credit</) // no reason to pick
    const it_ = draw(modelOf({ companies: COMPANY_ONE }), 'it')
    for (const part of ['Mettere Moda Demo in blocco?', 'MODA-DEMO · per i nuovi ordini', 'Perché (se vuoi)', 'Metti in blocco']) expect(it_, part).toContain(part)
  })

  it('the source: the factory Modal with the red pause tile, a danger button with the pause icon, no key hint', () => {
    const view = source('view/HoldCard.tsx')
    expect(view).toContain("import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'")
    expect(view).toContain('icon={Pause}')
    expect(view).toContain('tone="red"')
    expect(view).toContain("title={t('hold.dialog.title', { name })}")
    expect(view).toContain("subtitle={t('hold.dialog.sub', { code })}")
    expect(view).toContain('<p className="fw-cdp-hold-p">{t(\'hold.dialog.body\', { name })}</p>')
    expect(view).toContain("<Pause size={14} aria-hidden /> {t('hold.dialog.confirmPlace')}")
    expect(view).toContain('<Button variant="danger" onClick={confirm}')
    expect(view).not.toMatch(/SubmitHint|REASONS/)
    expect(source('depth.css')).toMatch(/\.fw-cdp-hold-p \{\s*margin: 0;\s*color: var\(--nds-text-2\);/)
  })

  it('the company line only for a customer of every company while the group has more than one (holdCompanyChoice)', () => {
    expect([holdCompanyChoice(null, COMPANIES), holdCompanyChoice(null, COMPANY_ONE), holdCompanyChoice(COMPANIES[0]!.id, COMPANIES)]).toEqual([true, false, false])
    const many = draw(modelOf())
    expect(many).toContain('<select')
    expect(many).toContain('Every company')
    expect(draw(modelOf({ companies: COMPANY_ONE }))).not.toContain('<select')
    expect(draw(modelOf({ party: { name: 'Moda Demo', code: 'MODA-DEMO', companyId: COMPANIES[0]!.id } }))).not.toContain('<select')
  })

  it('no why typed: the window sends its "No reason given" (en / it); a person\'s hold carries PLACED_REASON (OTHER), no reason picked', () => {
    expect(source('view/HoldCard.tsx')).toContain("const confirm = () => actions?.onConfirm?.(t('hold.dialog.noWhy'))")
    const hook = source('use-depth.ts')
    expect(hook).toContain("reason: PLACED_REASON, words: dialog.draft.words.trim() || (noWhy ?? '').trim() }")
    expect(hook).toContain('onConfirm: (noWhy?: string) => void confirmHold(noWhy)')
    expect(hook).toContain("const openPlace = (company?: string | null) => setHoldDialog({ kind: 'place', draft: { companyId: company ?? companyId, words: '' }")
    expect(PLACED_REASON).toBe('OTHER')
    expect(HOLD_WHY_MAX).toBe(200)
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, [NS])[NS] ?? {})
      expect(t('hold.dialog.noWhy'), locale).not.toBe('hold.dialog.noWhy')
    }
    expect(createTranslator('en', messagesFor('en', [NS])[NS] ?? {})('hold.dialog.noWhy')).toBe('No reason given')
    expect(createTranslator('it', messagesFor('it', [NS])[NS] ?? {})('hold.dialog.noWhy')).toBe('Nessun motivo indicato')
  })

  // owr-s2-21 (pin moved: "Running orders go on, but their shipments wait") — the Owner, 2026-11-30 13:02, "Follow the design": a hold stops
  // new orders and the office's Confirm; running orders go on and ship (the server no longer refuses or holds their shipments).
  it('the paragraph says what a hold truly does: new orders stop, incoming says so, running orders go on and ship, quotes warn, the portal reads nothing', () => {
    const en = createTranslator('en', messagesFor('en', [NS])[NS] ?? {})
    const body = en('hold.dialog.body', { name: 'X' })
    for (const part of ['no new order for X', '“Customer on hold”', 'Running orders go on and ship.', 'Quotes show a warning', 'The customer reads nothing of it']) expect(body, part).toContain(part)
    expect(body).not.toMatch(/shipments wait/)
    expect(createTranslator('it', messagesFor('it', [NS])[NS] ?? {})('hold.dialog.body', { name: 'X' })).toContain('Gli ordini in corso proseguono e si spediscono.')
    expect(body).not.toMatch(/one button|with one press/) // a release asks why (the Terms tab's Release…)
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, [NS])[NS] ?? {})
      for (const key of ['title', 'sub', 'body', 'why', 'whyHint', 'noWhy', 'confirmPlace']) expect(t(`hold.dialog.${key}`, { name: 'X', code: 'Y' }), `${locale} ${key}`).not.toBe(`hold.dialog.${key}`)
    }
  })

  it('mounted ONCE per record (the container), Terms and Money mount none; the record\'s menu opens it while mayPlace', () => {
    const provider = source('CustomerDepth.tsx')
    expect(provider).toContain('export function useCustomerHold(party: Party | null | undefined)')
    expect(provider).toContain('window: party ? <HoldDialogView model={holdModelOf(state, party, prefix)} actions={{ ...state.holds, onPlace: place }} /> : null,')
    expect(provider).toContain("mayPlace: state.can.hold && (state.holds.read.status === 'ready' ? state.holds.read.value.mayPlace : true),")
    expect(provider.match(/<HoldDialogView /g)).toHaveLength(1)
    const record = source('../record/CustomerRecord.tsx')
    expect(record).toContain('const hold = useCustomerHold(record.party)')
    expect(record).toContain('{...(hold.mayPlace ? { onPutOnHold: hold.place } : {}) /* owr-s2-20 */}')
    expect(record.match(/\{hold\.window /g)).toHaveLength(1)
    expect(source('../record/money/CustomerMoney.tsx')).not.toContain('{hold.window')
    expect(source('../record/view/terms/TermsTab.tsx')).not.toMatch(/<HoldDialogView|import \{ HoldDialogView/)
  })
})
