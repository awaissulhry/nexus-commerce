import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { overrideWarningsOf } from '../../../../lib/window-shell/override'
import { CANCEL_BLOCKED, CANCEL_CHECK, order } from '../_demo/fixtures'
import type { CancelCheck } from '../api'
import { cancelConfirmHeld, cancelDraftsOnly, cancelGoesOn } from '../daily-model'
import { writeProblem } from '../model'
import { base } from './fixtures'
import { CancelDialog } from './view/DailyDialogs'

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place (as lines-held.vitest.test.ts).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

/**
 * owr-s2-a40a44 (design/finish-audit-2026-12-03 BLOCKS A44; the override kit; the server: owr-ov-a5, moves.ts cancelOrderInCommand) —
 * the office's cancel of an order whose ONLY stop is its own DRAFT work orders: the dialog lets it go on (a warning line, not "cannot be
 * cancelled"); Cancel order is sent, the server answers 409 `override/CANCEL_DRAFT_WORK_ORDERS` and the ONE "Do it anyway…" window opens
 * over the dialog; its act is the cancel's own "Cancel order", sent again with `override` (a new Idempotency-Key per send). Both doors:
 * the order page (use-lines-acts) and the Orders sheet's row (use-order-command-door). A draft shared with another order is a HARD stop
 * (`check/DRAFT_WORK_ORDER_SHARED`): its words in the dialog, never "Do it anyway". A40 has no web door (see the lane's report).
 * Every name and number is made up.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: (typeof LOCALES)[number]) => createTranslator(locale, messagesFor(locale, ['orders']).orders!)

const DRAFTS = CANCEL_BLOCKED.impact.blocks.filter((block) => block.code === 'DRAFT_WORK_ORDERS')
/** Only its draft work orders stop the cancel. */
const DRAFTS_ONLY: CancelCheck = { ...CANCEL_BLOCKED, impact: { ...CANCEL_BLOCKED.impact, blocks: DRAFTS } }
const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)

describe('owr-s2-a40a44 A44: only its draft work orders stop the cancel → it goes on', () => {
  it('the rule: the drafts alone go on; nothing stopping goes on; drafts with any other stop, or another stop alone, stay held', () => {
    expect(DRAFTS).toHaveLength(1)
    expect(cancelDraftsOnly(DRAFTS_ONLY)).toBe(true)
    expect(cancelGoesOn(DRAFTS_ONLY)).toBe(true)
    expect(cancelGoesOn(CANCEL_CHECK)).toBe(CANCEL_CHECK.impact.cancellable)
    expect(cancelDraftsOnly(CANCEL_BLOCKED)).toBe(false)
    expect(cancelGoesOn(CANCEL_BLOCKED)).toBe(false)
    const shipmentOnly: CancelCheck = { ...CANCEL_BLOCKED, impact: { ...CANCEL_BLOCKED.impact, blocks: CANCEL_BLOCKED.impact.blocks.filter((block) => block.code === 'SHIPMENT_IN_PREPARATION') } }
    expect(cancelGoesOn(shipmentOnly)).toBe(false)
    expect(cancelDraftsOnly(null)).toBe(false)
    expect(cancelGoesOn(null)).toBe(false)
  })

  it('Cancel order waits only for the reason and the typed number (as a cancel nothing stops); a blocked order stays held', () => {
    const number = 'SO-2026-0088'
    expect(cancelConfirmHeld({ check: DRAFTS_ONLY, reason: ' ', typed: number, number })?.key).toBe('cancel.held.reason')
    expect(cancelConfirmHeld({ check: DRAFTS_ONLY, reason: 'The customer withdrew it', typed: 'so-2026-0088', number })?.key).toBe('cancel.held.number')
    expect(cancelConfirmHeld({ check: DRAFTS_ONLY, reason: 'The customer withdrew it', typed: number, number })).toBeNull()
    expect(cancelConfirmHeld({ check: CANCEL_BLOCKED, reason: 'x', typed: number, number })?.key).toBe('cancel.held.blocked')
  })

  it('drawn (en + it): the warning line, the reason and the number — never "cannot be cancelled"; a blocked order keeps its words', () => {
    const value = order('READY')
    const record = base('sales', value).record
    for (const locale of LOCALES) {
      const t = words(locale)
      const drafts = textOf(render(createElement(CancelDialog, { order: value, model: { ...record, cancelCheck: { value: DRAFTS_ONLY, problem: null } } }), locale))
      expect(drafts, locale).toContain(t('cancel.draftsOnly'))
      expect(drafts, locale).not.toContain(t('cancel.blocked'))
      expect(drafts, locale).toContain(t('cancel.reason'))
      const blocked = textOf(render(createElement(CancelDialog, { order: value, model: { ...record, cancelCheck: { value: CANCEL_BLOCKED, problem: null } } }), locale))
      expect(blocked, locale).toContain(t('cancel.blocked'))
      expect(blocked, locale).not.toContain(t('cancel.draftsOnly'))
    }
  })

  it('drawn: the server’s warning opens the ONE "Do it anyway…" window over the dialog, its act the cancel’s own "Cancel order"', () => {
    const value = order('READY')
    const record = base('sales', value).record
    const warning = 'Its draft work orders are cancelled first in Production (WO-00023). They are cancelled with the order.'
    const html = render(createElement(CancelDialog, { order: value, model: { ...record, cancelCheck: { value: DRAFTS_ONLY, problem: null }, cancelAnyway: { warnings: [{ code: 'CANCEL_DRAFT_WORK_ORDERS', words: warning }] } } }), 'en')
    expect(html.match(/data-modal=""/g)).toHaveLength(2)
    expect(textOf(html)).toContain(warning)
    expect(textOf(html)).toContain(words('en')('cancel.go'))
    const closed = render(createElement(CancelDialog, { order: value, model: { ...record, cancelCheck: { value: DRAFTS_ONLY, problem: null }, cancelAnyway: null } }), 'en')
    expect(closed.match(/data-modal=""/g)).toHaveLength(1)
  })
})

describe('the Cancel window says before the press whether there is a way back', () => {
  const row = { kind: 'LOWER_TO_ORDER' as const, workOrderId: 'wo-1', number: 'WO-00021', status: 'RELEASED', route: 'LOWER_RELEASED' as const, cells: [], extra: 0, held: null, reprint: false, appliesNow: true }
  const said = (plan: readonly object[], locale: 'en' | 'it') => {
    const value = order('READY')
    const check = { ...CANCEL_CHECK, workOrders: { extra: [], needsOutcome: false, words: null, outcomes: [], plan } } as unknown as typeof CANCEL_CHECK
    return textOf(render(createElement(CancelDialog, { order: value, model: { ...base('sales', value).record, cancelCheck: { value: check, problem: null } } }), locale))
  }
  it.each([
    ['pieces come off a released work order in this press: none', [row], 'cancel.forGood', 'cancel.reversal'],
    ['the change waits for production: until production makes it', [{ ...row, appliesNow: false }], 'cancel.reversal', 'cancel.forGood'],
    ['only a draft work order: the order can still go on', [{ ...row, status: 'DRAFT' }], 'cancel.reversal', 'cancel.forGood'],
    ['no work order', [], 'cancel.reversal', 'cancel.forGood'],
  ] as const)('%s', (_words, plan, yes, no) => {
    for (const locale of ['en', 'it'] as const) {
      expect(said(plan, locale), locale).toContain(words(locale)(yes))
      expect(said(plan, locale), locale).not.toContain(words(locale)(no))
    }
  })
})

describe('the Cancel window opened to answer the customer\'s ask', () => {
  it('says who asked, starts the reason with their words, asks for no number; what it changes and that there is no way back stay', () => {
    const value = order('READY')
    const record = { ...base('sales', value).record, cancelCheck: { value: CANCEL_CHECK, problem: null } }
    for (const locale of LOCALES) {
      const t = words(locale)
      const plain = render(createElement(CancelDialog, { order: value, model: record }), locale)
      const asked = render(createElement(CancelDialog, { order: value, model: { ...record, draft: { reason: 'The event was called off.' } }, asked: { customer: 'Brand Alpha' } }), locale)
      expect(textOf(asked), locale).toContain(t('cancel.asked', { customer: 'Brand Alpha' }))
      expect(asked, locale).toContain('The event was called off.')
      expect(textOf(asked), locale).toContain(t('cancel.reversal'))
      expect((plain.match(/<input/g) ?? []).length - (asked.match(/<input/g) ?? []).length, locale).toBe(1)
      expect(textOf(plain), locale).not.toContain('Brand Alpha asked')
    }
  })
})

describe('owr-s2-a40a44 A44: the answers — a warning opens the window; the shared draft is a hard stop in words', () => {
  it('409 override/CANCEL_DRAFT_WORK_ORDERS is the window’s warning; check/DRAFT_WORK_ORDER_SHARED never is', () => {
    const warned = refusal([{ path: 'override/CANCEL_DRAFT_WORK_ORDERS', message: 'Its draft work orders … They are cancelled with the order.' }])
    expect(overrideWarningsOf(warned)?.map((warning) => warning.code)).toEqual(['CANCEL_DRAFT_WORK_ORDERS'])
    const shared = refusal([{ path: 'check/DRAFT_WORK_ORDER_SHARED', message: 'WO-00023 also makes SO-2026-0091: take this order’s lines off it, or cancel it on its own page; then cancel the order.' }])
    expect(overrideWarningsOf(shared)).toBeNull()
  })

  it('the hard stop is said with its words (they name the drafts and the other orders), nothing read again; other refusals as before', () => {
    const message = 'WO-00023 also makes SO-2026-0091: take this order’s lines off it, or cancel it on its own page; then cancel the order.'
    expect(writeProblem(refusal([{ path: 'check/DRAFT_WORK_ORDER_SHARED', message }]))).toEqual({ key: 'cancel.sharedDraft', params: { words: message }, reload: false })
    expect(writeProblem(refusal([{ path: 'version', message: 'x' }]))).toEqual({ key: 'problem.write.moved', reload: true })
    expect(writeProblem(new ApiError('conflict', 409, 'invalid_state', 'x'))).toEqual({ key: 'problem.write.state', reload: true })
    for (const locale of LOCALES) expect(words(locale)('cancel.sharedDraft', { words: message }), locale).toContain(message)
  })

  it('every new word in English and Italian', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      for (const key of ['cancel.draftsOnly', 'cancel.sharedDraft']) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })
})

describe('owr-s2-a40a44 A44: both doors send the SAME cancel again with the override (a new key per send)', () => {
  it('the call: the override only when given; each send its own Idempotency-Key', () => {
    const api = read('../api.ts')
    expect(api).toContain('extraOutcome?: ExtraOutcome; /* owr-s2-a40a44 (BLOCKS A44) */ override?: OverrideInput }')
    expect(api).toMatch(/\/cancel`, \{ body, schema: .*idempotencyKey: newIdempotencyKey\(\) \}/)
  })

  it('the order page (use-lines-acts): the warning keeps the dialog and opens the window; its act sends what was asked with the reason', () => {
    const acts = read('./use-lines-acts.ts')
    expect(acts).toContain('const warnings = override ? null : overrideWarningsOf(error)')
    expect(acts).toContain('setCancelAnyway({ warnings, asked })')
    expect(acts).toContain('...(override ? { override } : {})')
    expect(acts).toContain('onCancelOrder: (reason, typed, extraOutcome) => cancel({ reason, typed, extraOutcome: extraOutcome ?? null })')
    expect(acts).toContain('if (cancelAnyway) cancel(cancelAnyway.asked, override)')
    expect(acts).toContain("setNotice({ tone: 'success', words: cancelledNoticeOf(answer.workOrders) })") // gh-s1-cancel-words (F6): + what followed
  })

  it('the Orders sheet’s row (use-order-command-door): the first send may open the window; the second sends the override', () => {
    const door = read('../list/commands/use-order-command-door.ts')
    expect(door).toContain('const warnings = anyway ? overrideWarningsOf(error) : null')
    expect(door).toContain('cancelAnyway: { warnings }')
    expect(door).toContain(".order, 'cancel', true)")
    expect(door).toContain('...(asked.extraOutcome ? { extraOutcome: asked.extraOutcome } : {}), override })).order')
    // The refusal is still said in the dialog, what was typed kept (F-CP-108's pin).
    expect(door).toContain('update(mine, (m) => ({ ...m, busy: false, dialogProblem: words }))')
    const view = read('../list/commands/view/OrderCommandWindow.tsx')
    expect(view).toContain('cancelAnyway: model.cancelAnyway ?? null')
    expect(view).toContain('onCancelAnyway: actions?.onCancelAnyway')
  })

  it('ONE window: the kit’s, inside the ONE cancel dialog both hosts mount (never a window of our own)', () => {
    const dialogs = read('./view/DailyDialogs.tsx')
    expect(dialogs).toContain("import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'")
    expect(dialogs).toContain("act={{ words: t('cancel.go'), run: (override) => actions?.onCancelAnyway?.(override), busy: model.busy }}")
    expect(dialogs).toContain('export function CancelDialog({ order, model, actions, asked = null }: { order: Order; model: CommandDialogModel; actions?: CommandDialogActions; asked?: { readonly customer: string } | null } /* F-CP-108: type only */)')
    // The order page and the orders' own window (also when it answers a customer's ask) mount it: nobody else, no copy.
    expect(read('./view/Dialogs.tsx')).toContain('<CancelDialog order={order} model={model} actions={actions} />')
    expect(read('../list/commands/view/OrderCommandWindow.tsx')).toContain('<CancelDialog order={order} model={dialogModel} actions={dialogActions} asked={model.asked ?? null} />')
  })
})
