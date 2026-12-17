import { newIdempotencyKey } from '../../api/client'
import type { Door } from '../model'
import { createBodyOf, stepsAfter, type DraftFile, type ReturnDraft, type SentSoFar, type Step } from './model'
import type { Created } from './api'

/**
 * s4 (N29) — Send, as ONE sequence that can be taken up again: the case is made (one Idempotency-Key per body, kept in the draft BEFORE the
 * call, so a lost answer pressed again gives the same case), then each amount and each photo in turn; every step that arrived is written in
 * the draft at once. Nothing is sent twice; what did not arrive is named and tried again on its own, and the case stands either way.
 */
export interface SendPorts {
  readonly door: Door
  readonly companyId: string | null
  readonly create: (body: Readonly<Record<string, unknown>>, idempotencyKey: string) => Promise<Created>
  readonly amount: (caseId: string, lineId: string, amount: number) => Promise<unknown>
  readonly file: (caseId: string, lineId: string | null, file: DraftFile) => Promise<void>
  /** Keeps the draft in the browser (and on the screen). */
  readonly keep: (draft: ReturnDraft) => Promise<void>
  readonly mint?: () => string
}

export interface FailedStep {
  readonly step: Step
  readonly error: unknown
}
export interface SendResult {
  readonly draft: ReturnDraft
  readonly sent: SentSoFar
  /** Empty: all of it arrived and the draft may go. */
  readonly failed: readonly FailedStep[]
}

export async function sendDraft(start: ReturnDraft, ports: SendPorts): Promise<SendResult> {
  let draft = start
  const keep = async (next: ReturnDraft) => {
    draft = next
    await ports.keep(next)
  }
  let sent = draft.sent
  if (sent === null) {
    const body = createBodyOf(ports.door, draft, ports.companyId)
    const text = JSON.stringify(body)
    if (draft.sendKey?.body !== text) await keep({ ...draft, sendKey: { body: text, key: (ports.mint ?? newIdempotencyKey)() } })
    const made = await ports.create(body, draft.sendKey!.key)
    sent = { id: made.id, number: made.number, lineOf: Object.fromEntries(draft.rows.flatMap((row, index) => (made.lineIds[index] === undefined ? [] : [[row.key, made.lineIds[index]]]))), amounts: [], files: [] }
    await keep({ ...draft, sent })
  }
  const failed: FailedStep[] = []
  for (const step of stepsAfter(draft)) {
    try {
      if (step.kind === 'amount') {
        await ports.amount(sent.id, step.lineId, step.amount)
        sent = { ...sent, amounts: [...sent.amounts, step.row.key] }
      } else {
        await ports.file(sent.id, step.lineId, step.file)
        sent = { ...sent, files: [...sent.files, step.file.id] }
      }
    } catch (error) {
      failed.push({ step, error })
      continue
    }
    await keep({ ...draft, sent })
  }
  return { draft, sent, failed }
}
