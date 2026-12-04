import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'

/**
 * owr-s2-ov1a (BLOCKS A4; the Owner 12-04 "everything overridable"; P core.js:630 binDraft, app.js:65 "Delete this draft?"): the office
 * deletes a draft the customer started too. The server answers the first press with the warning `override/CUSTOMER_DRAFT` (409); the
 * sheet's "Delete the draft" window then opens the ONE "Do it anyway…" window (lib/window-shell) and sends the same delete again with
 * the reason (the POST door; the reason stays in the history). The customer is told nothing (as P).
 */

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-ov1a: Delete the draft — a draft the customer started, with a reason', () => {
  it('the call: the office discard’s POST door, the override only when given', () => {
    const api = source('./api.ts')
    expect(api).toContain('export function discardDraft(api: ApiClient, requestId: string, version: number, override?: OverrideInput, idempotencyKey: string = newIdempotencyKey())')
    expect(api).toContain("api.post(`/sales/order-requests/${encodeURIComponent(requestId)}/discard`, { body: { version, ...(override ? { override } : {}) }")
  })

  it('the window: a 409 of warnings opens the ONE Do it anyway window with the same act; any other refusal is said as before', () => {
    const win = source('./windows/DeleteDraftsWindow.tsx')
    expect(win).toContain("import { DoItAnywayWindow } from '../../../../../../lib/window-shell/view/DoItAnywayWindow'")
    expect(win).toContain('const said = override ? null : overrideWarningsOf(error)')
    expect(win).toContain("act={{ words: t('office.delete.go', { count: anyway.rows.length }), busy, run: (override) => void run(anyway.rows, override, anyway.done) }}")
    expect(win).toContain('setProblem(refusalWordsOf(last, t))')
    // Never a second window of our own (the kit's only).
    expect(win.match(/<Modal\b/g)).toHaveLength(1)
  })

  it('the warning’s words: what the office reads (en + it), never a refusal', () => {
    expect(OFFICE_DRAFT_WORDS.CUSTOMER_DRAFT.en).toBe('The customer started this draft: deleting it takes it away from the customer too.')
    expect(OFFICE_DRAFT_WORDS.CUSTOMER_DRAFT.it).toBe('Questa bozza l’ha iniziata il cliente: se la elimini, sparisce anche per il cliente.')
  })
})
