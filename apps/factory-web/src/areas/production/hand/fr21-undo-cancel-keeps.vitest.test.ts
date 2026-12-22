import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { SKILL_WARN, type HandRequest } from '../../../lib/team-hand/requests'
import { HAND_NS, sendUndo, undoAgain, undoLeft, undoOfTakeBack, type HandUndo } from './model'

/**
 * FR-12 (fix round 2026-12-21, R2 #7; video build PR-12's leftover) — the office's hand acts: the Undo of a take back gives the baskets
 * back; to a person without the skill that give back is held and "Do it anyway…" asks for a reason. Cancel there dropped the Undo: the
 * toast's button had gone the moment the window opened (`runUndo` said "over"), and Cancel said nothing more. Now Cancel keeps it: the
 * toast's button stays while the window asks, and a fresh toast offers the held gives back again — the SAME steps, so the same
 * Idempotency-Keys (a refused give wrote nothing: the same key carries it again). The leave rule is the pure `undoLeft`. Made-up people.
 * Written, not run (Owner rule: checks at the end).
 */

const WARN_WORDS = 'Petra Printer has no skill for Cutting. Give the reason to assign anyway.'
const warned = () => new ApiError('conflict', 409, 'conflict', WARN_WORDS, null, [{ path: 'refusal/OVERRIDE_REASON_NEEDED', message: WARN_WORDS }])
const ROW = { assignment: { id: 'as-9', version: 1, workerId: 'w-petra' }, backTo: null }
const REASON = 'Helping another line'

/** As the office's engine keys an Undo ONCE when its toast is drawn (use-hand-acts `keyed`): each step its own key, kept for every press. */
const keyed = (undo: HandUndo): HandUndo => undo.map((step, at) => ({ ...step, idempotencyKey: step.idempotencyKey ?? `undo-key-${at + 1}` }))

/** Sends as the office's engine does, through a fake that answers by the call's number; what was sent is kept. */
function sender(answer: (call: number) => unknown) {
  const sent: HandRequest<unknown>[] = []
  const send = async (step: HandRequest<unknown>) => {
    sent.push(step)
    const out = answer(sent.length)
    if (out instanceof Error) throw out
    return out
  }
  return { sent, send }
}

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('FR-12 (R2 #7) — Cancel in "Do it anyway…" of an Undo keeps the Undo (undoLeft)', () => {
  it('a held give back, then Cancel: the Undo is offered again for it, the same step with the same key, in the act\'s own words; go → done', async () => {
    const undo = keyed(undoOfTakeBack('w-petra', [{ bundleIds: ['bnd-0431'], wholeSteps: [] }]))
    const first = await sendUndo(undo, sender((call) => (call === 1 ? warned() : ROW)).send)
    expect(first).toMatchObject({ went: 0, lost: false })
    expect(first.held).toHaveLength(1)

    // Cancel: nothing went, so the toast says the act's own words again, with an Undo for the held give back
    const left = undoLeft(first.held, first.went)
    expect(left.partly).toBe(false)
    expect(left.again).toEqual([undo[0]])
    expect(left.again[0]!.idempotencyKey).toBe('undo-key-1')

    // pressed again: the same request with the same key — the warning asks again (the refused give wrote nothing)
    const pressed = sender((call) => (call === 1 ? warned() : ROW))
    const second = await sendUndo(left.again, pressed.send)
    expect(pressed.sent.map((step) => step.idempotencyKey)).toEqual(['undo-key-1'])
    expect(pressed.sent[0]!.body).toEqual({ workerId: 'w-petra', bundleIds: ['bnd-0431'] })
    expect(second.held).toHaveLength(1)

    // "Do it anyway…" with a reason this time: only the held one goes, with the reason → done
    const goes = sender(() => ROW)
    const done = await sendUndo(undoAgain(second.held, { reason: REASON, codes: [SKILL_WARN] }), goes.send)
    expect(done).toMatchObject({ went: 1, held: [], lost: false })
    expect(goes.sent.map((step) => step.body)).toEqual([{ workerId: 'w-petra', bundleIds: ['bnd-0431'], overrideReason: REASON }])
  })

  it('some went before the window: Cancel says "Partly undone…" and offers ONLY the held ones again, with their keys', async () => {
    const undo = keyed(undoOfTakeBack('w-petra', [{ bundleIds: ['bnd-1', 'bnd-2'], wholeSteps: ['op-8'] }]))
    const first = await sendUndo(undo, sender((call) => (call === 1 ? ROW : warned())).send)
    expect(first.went).toBe(1)
    const left = undoLeft(first.held, first.went)
    expect(left.partly).toBe(true)
    expect(left.again).toEqual([undo[1], undo[2]])
    expect(left.again.map((step) => step.idempotencyKey)).toEqual(['undo-key-2', 'undo-key-3'])
    expect(left.again.map((step) => step.body)).toEqual([
      { workerId: 'w-petra', bundleIds: ['bnd-2'] },
      { workerId: 'w-petra', workOrderOperationId: 'op-8' },
    ])
  })

  it('nothing held: nothing to offer ("Undone." when some went, as before)', () => {
    expect(undoLeft([], 0)).toEqual({ again: [], partly: false })
    expect(undoLeft([], 2)).toEqual({ again: [], partly: true })
  })

  it('"Partly undone…" in en and it; the button keeps its one word', () => {
    expect(CATALOGUE.en[HAND_NS]?.['undo.partly']).toBe('Partly undone. Undo the rest with a reason.')
    expect(CATALOGUE.it[HAND_NS]?.['undo.partly']).toBe('Annullato in parte. Annulla il resto con un motivo.')
    expect(CATALOGUE.en[HAND_NS]?.['undo.undo']).toBe('Undo')
    expect(CATALOGUE.it[HAND_NS]?.['undo.undo']).toBe('Annulla')
  })
})

describe('FR-12 (R2 #7) — the engine: the toast keeps its Undo while the window asks; Cancel offers it again', () => {
  const engine = read('./use-hand-acts.tsx')

  it('runUndo says "asks" (not "over") when "Do it anyway…" opens, so the toast\'s button stays; only "over" takes it away', () => {
    expect(engine).toContain("const runUndo = async (steps: HandUndo, words: string, giveWords: string, endBar: () => void, before = 0): Promise<'over' | 'again' | 'asks'> => {")
    expect(engine).toMatch(/setHeld\(ask\)\s*\n\s*return 'asks'/)
    // the one Undo bar of every page (lib/undo): "asks" keeps its button, "again" (a lost answer) keeps the bar, "over" takes it away
    expect(engine).toContain("const UNDO_END = { over: 'said', again: 'lost', asks: 'kept' } as const")
    expect(engine).toContain('undo: async () => UNDO_END[await runUndo(steps, words, giveWords, () => bar.end())]')
    expect(engine).toContain("if (sent.lost) return 'again'")
    // a lost answer of the window: said, and only then the window stands again; decided: the bar behind it goes
    expect(engine).toMatch(/if \(state === 'over'\) endBar\(\)\s*\n\s*if \(state !== 'again'\) return/)
    expect(engine).toMatch(/toast\(t\('undo\.failed'\), 'danger'\)\s*\n\s*setHeld\(ask\)/)
  })

  it('Cancel (leave) offers the held gives back again through the ONE toast maker, with the same steps (keyed once, never again)', () => {
    expect(engine).toMatch(/endBar\(\)\s*\n\s*const left = undoLeft\(sent\.held, went\)/)
    expect(engine).toContain("if (left.again.length > 0) offerUndo(left.partly ? t('undo.partly') : words, left.again, giveWords)")
    expect(engine).toContain("else if (left.partly) toast(t('undo.done'), 'success')")
    // the steps are keyed once, where the act's toast is made; offerUndo never keys them again
    expect(engine).toContain('offerUndo(words, keyed(undo), giveWords)')
    expect(engine).toMatch(/const offerUndo = \(words: string, steps: HandUndo, giveWords: string\): void => \{\s*\n\s*const bar: UndoHandle = doneWithUndo\(\{ message: words, undo: /)
  })
})
