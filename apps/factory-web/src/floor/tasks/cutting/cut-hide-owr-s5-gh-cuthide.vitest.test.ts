import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { cutAnyway, type CutBody } from './api'
import { LEAVING_ACTIONS, sameCut, UNDO_WORDS } from './model'
import { CUT_WORDS } from './view/CutView'

/**
 * owr-s5-gh-cuthide (glitch hunt S5-10, -11, -12, -13, -28, -29, -32): Cut a hide at the table.
 * - S5-10: sets cut from the leather but not saved were dropped by the frame's Home, Help, My day, Clock, the queue or a badge scan;
 *   now every way out asks "Save them as cut first?" (the screen's own question), and the words no longer say they stay on the tablet.
 * - S5-11: a concession cut whose answer was lost said "Not on this tablet" and a second try made a second cut; now it says it may be
 *   recorded, and Try again (or the same save) sends the SAME cut under its client id.
 * - S5-12: "Cut anyway" on a lot cut under concession always failed (the signed cut carried no lot override); now the kit's window asks
 *   the reason and the lead signs the same cut again with it.
 * - S5-13: Cancel / Esc while the lead's PIN was checked made a second signed cut possible; now held while busy.
 * - S5-28, -29, -32: one undo per tap in floor words; the table's other refusals in floor words; no Undo after a Hide done that cut nothing.
 * Made-up data.
 */

const source = readFileSync(new URL('./Cut.tsx', import.meta.url), 'utf8')
const cut = (over: Partial<CutBody> = {}): CutBody => ({ hideId: 'hide-1', lines: [{ workOrderSizeId: 'cell-1', sets: 2 }], clientEventId: 'evt-1', ...over })

describe('owr-s5-gh-cuthide — Cut a hide', () => {
  it('S5-10: every way out of the frame asks first; the screen’s Home and a badge scan too', () => {
    for (const type of ['home', 'help', 'myday', 'clock', 'queue', 'nav', 'back', 'sign-out', 'crew-add', 'crew-chip'] as const) expect(LEAVING_ACTIONS.has(type), type).toBe(true)
    for (const type of ['menu', 'language', 'locale', 'stay', 'undo', 'undo-close'] as const) expect(LEAVING_ACTIONS.has(type), type).toBe(false)
    expect(source).toContain('<CutView model={model} onFrame={onFrameGuarded}')
    expect(source).toContain("return leave({ kind: 'frame', action: { type: 'home' } })")
    expect(source).toMatch(/if \(read\.kind === 'badge'\) \{\s+\/\/ owr-s5-gh-cuthide[^\n]*\n\s+if \(draft\.length > 0 && stage !== 'workOrder'\)/)
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, ['floor-cutting'])['floor-cutting']!
      expect(words['sets.badgeFirst'], locale).toBeTruthy()
      expect(words['sets.draftNote'], locale).not.toMatch(/stay on this tablet|restano su questo tablet/)
    }
  })

  it('S5-11: the same cut again after a lost answer is the same cut; another one is not', () => {
    expect(sameCut(cut(), cut({ clientEventId: 'evt-2' }))).toBe(true)
    expect(sameCut(cut(), cut({ lines: [{ workOrderSizeId: 'cell-1', sets: 3 }] }))).toBe(false)
    expect(sameCut(cut(), cut({ done: { remnant: null } }))).toBe(false)
    expect(source).toContain("if (answer.problem.kind === 'offline') {\n        lostCut.current = pending.cut")
    expect(source).toContain("setRefusal({ kind: 'lost', code: hide.hide.code })")
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, ['floor-cutting'])['floor-cutting']!
      expect(words['refusal.lost.title'], locale).toBeTruthy()
      expect(words['refusal.lost.body'], locale).toBeTruthy()
    }
  })

  it('S5-12: "Cut anyway" answers the lot’s override warnings, and sends the reason with the SAME signed cut', async () => {
    const sent: { body: Record<string, unknown>; key: string | undefined }[] = []
    const held = new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: 'override/LOT_QUARANTINE', message: 'Lot DEMO-LOT-3 is in quarantine.' }])
    const api = {
      get: async () => ({}),
      request: async (_method: string, _path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
        sent.push({ body: options.body, key: options.idempotencyKey })
        if (sent.length === 1) throw held
        return { cut: { id: 'cut-1' }, hide: { id: 'hide-1', code: 'HD-1', state: 'IN_STOCK', left: '2', closed: false }, replayed: false }
      },
    } as unknown as ApiClient
    const sign = { lead: { badgeCode: 'BADGE-7' }, pin: '4821', reasonCode: 'SHADE_OK', warnings: [] } as unknown as Parameters<typeof cutAnyway>[3]
    const first = await cutAnyway(api, 'wo-1', cut(), sign)
    expect(first.ok).toBe(false)
    expect(first.ok ? null : first.overrides).toEqual([expect.objectContaining({ code: 'LOT_QUARANTINE' })])
    const override = { reason: 'Quality accepts the lot for this order', codes: ['LOT_QUARANTINE'] }
    await cutAnyway(api, 'wo-1', cut({ override }), sign)
    expect(sent[1]!.key).toBe(sent[0]!.key)
    expect((sent[1]!.body.cut as Record<string, unknown>).override).toEqual(override)
    expect(source).toContain('if (concession.forAnyway) {')
  })

  it('S5-13: Cancel and Esc wait while the lead’s PIN is checked', () => {
    expect(source).toContain("return anyway?.busy ? feedback('warning') : setAnyway(null)")
    expect(source).toContain('anyway ? () => (anyway.busy ? undefined : setAnyway(null))')
  })

  it('S5-28, -29, -32: one undo at a time in floor words; the table’s refusals in floor words; no Undo for a cut-less Hide done', () => {
    expect(source).toContain('if (!cutId || !online || undoing.current) return feedback')
    for (const code of ['HIDE_USED_UP', 'NO_PIECES', 'NOT_FOR_CELL', 'CELL_ALL_CUT', 'AREA_UNKNOWN', 'AREA_EXCEEDED', 'REMNANT_TOO_LARGE', 'MACHINE_UNSAFE']) expect(CUT_WORDS as readonly string[], code).toContain(code)
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, ['floor-cutting'])['floor-cutting']!
      for (const code of UNDO_WORDS) expect(words[`last.undoRefused.${code}`], `${locale} ${code}`).toBeTruthy()
      expect(words['anyway.withReason'], locale).toBeTruthy()
    }
    expect(source).toContain("lastView.item?.result?.type !== 'CutLog'")
  })
})
