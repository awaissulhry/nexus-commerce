import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ComponentType } from 'react'
import { renderView, textOf } from '../../../lib/record-thread/parts/testing'
import { askedForByCustomer, requestedStep, returnsCan } from './model'
import { designScreen } from './record/fixtures'

/**
 * owr-buildc-ns8 (no-stops S8, design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/plan-BUILD-C.md; research-BASE.md (a); lead 43's
 * yes): a return the customer asked for (its claim link or its portal) opens REQUESTED, and every next step said "Authorise or reject the
 * return first" — with no button to do it (`POST /sales/returns/:id/authorise` had no web caller). Now, while REQUESTED: Authorise is the
 * band's ONE primary, Reject… the first of ⋯ (the reason the customer reads); for sales.returns.manage, never offline.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it'): Record<string, Record<string, string>> => JSON.parse(read(`../../../../messages/${locale}/sales-returns.json`)) as Record<string, Record<string, string>>
const view = designScreen.view as ComponentType<{ model: unknown }>
const draw = (id: string, locale: 'en' | 'it' = 'en') => renderView(view, designScreen.cases.find((item) => item.id === id)!.model, locale)
const bandOf = (html: string) => textOf(html.slice(html.indexOf('class="fw-rcf-dband'), html.search(/class="fw-rcf[ "]/)))
const ALL = returnsCan(['sales.returns.manage', 'sales.returns.view', 'sales.returns.receive'])

describe('owr-buildc-ns8: the customer’s ask is authorised or rejected on the return’s own page', () => {
  it('only a REQUESTED return waits for our yes', () => {
    expect(askedForByCustomer({ status: 'REQUESTED' })).toBe(true)
    for (const status of ['AUTHORISED', 'RECEIVED', 'INSPECTED', 'CLOSED', 'REJECTED', 'CANCELLED']) expect(askedForByCustomer({ status } as never), status).toBe(false)
  })

  it('held by the right first (sales.returns.manage), then offline', () => {
    expect(requestedStep(ALL, false)).toBeNull()
    expect(requestedStep(returnsCan(['sales.returns.view']), false)).toEqual({ key: 'held.right.manage' })
    expect(requestedStep(ALL, true)).toEqual({ key: 'held.offline' })
  })

  it('the band: Say yes (the words of Today) is the ONE primary while REQUESTED; Receive goods comes back once authorised', () => {
    const asked = bandOf(draw('rma-asked'))
    expect(asked).toContain('Requested')
    expect(asked).toContain('Say yes')
    expect(asked).not.toContain('Receive goods')
    const authorised = bandOf(draw('rma-lines'))
    expect(authorised).toContain('Receive goods')
    expect(authorised).not.toContain('Say yes')
    expect(bandOf(draw('rma-asked', 'it'))).toContain('Di’ di sì')
  })

  it('Reject… is the first of ⋯ only while REQUESTED; both doors share one held reason', () => {
    const band = read('./record/view/RmaRecordView.tsx')
    expect(band).toContain('const asked = askedForByCustomer(rma)')
    expect(band).toContain("...(asked ? [menuItem('reject', t('action.reject'), askedHeld, () => actions?.onDialog?.({ kind: 'reject', reason: '' }))] : []),")
    expect(band).toContain("<Button size=\"sm\" variant=\"primary\" heldReason={askedHeld} onClick={() => actions?.onDialog?.({ kind: 'authorise' })}>")
  })

  it('each window sends its own route with the version the page read, once (the window’s key); a reject needs its reason', () => {
    const api = read('./api.ts')
    expect(api).toContain("api.post(`/sales/returns/${seg(rma.id)}/authorise`, { body: { version: rma.version }, schema: oneReturn, idempotencyKey })")
    expect(api).toContain("api.post(`/sales/returns/${seg(rma.id)}/reject`, { body: { version: rma.version, reason }, schema: oneReturn, idempotencyKey })")
    const record = read('./record/RmaRecord.tsx')
    expect(record).toContain('await authoriseReturn(api, current, dialogKey.current)')
    expect(record).toContain('await rejectReturn(api, current, dialog.reason.trim(), dialogKey.current)')
    // owr-buildc-ns3b (the wave 1 look): each act reads the return again at once — Authorise → "Receive goods" without a reload
    expect(record).toContain("const after = async (words: Words, href?: string) => {\n    setReceipt({ tone: 'success', words, ...(href ? { href } : {}) })\n    await load()")
    const dialogs = read('./record/view/RmaDialogs.tsx')
    expect(dialogs).toContain('<SimpleDialog model={model} actions={actions} title="authorise.title" body="authorise.body" submit="authorise.submit" />')
    expect(dialogs).toContain('noteLabel="reject.reason" noteRequired')
  })

  it('the words, en + it', () => {
    for (const locale of ['en', 'it'] as const) {
      const w = words(locale)
      for (const [group, key] of [['action', 'authorise'], ['action', 'reject'], ['authorise', 'title'], ['authorise', 'body'], ['authorise', 'submit'], ['reject', 'title'], ['reject', 'body'], ['reject', 'reason'], ['reject', 'submit'], ['done', 'authorised'], ['done', 'rejected']] as const) {
        expect(w[group]?.[key]?.trim(), `${locale} ${group}.${key}`).toBeTruthy()
      }
    }
    expect([words('en').action!.authorise, words('it').action!.authorise]).toEqual(['Say yes', 'Di’ di sì'])
    expect([words('en').action!.reject, words('it').action!.reject]).toEqual(['Say no…', 'Di’ di no…'])
  })
})
