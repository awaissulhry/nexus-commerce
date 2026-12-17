import { newIdempotencyKey } from '../../api/client'
import { isApiError } from '../../api/errors'
import type { Door } from '../model'
import { createBodyOf, stepsAfter, type DraftFile, type ReturnDraft, type SentSoFar, type Step } from './model'
import type { Created } from './api'

/**
 * s4 (N29) — Send, as ONE sequence that can be taken up again: the case is made, then each amount and each photo in turn; every step that
 * arrived is written in the draft at once. The case's body and its one Idempotency-Key are kept BEFORE the call: an answer that never came
 * leaves them there, and the next Send sends that same body with that same key, so one draft never makes two cases. Only a refusal that says
 * nothing was made (`saysNotMade`) takes the key away, and then the draft may change. What did not arrive is named and tried again on its own;
 * the case stands either way.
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

/**
 * Whether this refusal says that no case was made. The first Send: every 4xx. Sent again after a silence: only 400, 409 and 422, which the
 * command itself answers after it looked for the first one; a sign-in, a right or a limit (401, 403, 429) is asked before that and says nothing
 * about it. A 500 may come after the case was made (the answer is read after it), and no answer, or one this web cannot read, says nothing.
 */
export const saysNotMade = (error: unknown, again: boolean): boolean => isApiError(error) && (again ? [400, 409, 422].includes(error.status) : error.status >= 400 && error.status < 500)

export async function sendDraft(start: ReturnDraft, ports: SendPorts): Promise<SendResult> {
  let draft = start
  const keep = async (next: ReturnDraft) => {
    draft = next
    await ports.keep(next)
  }
  let sent = draft.sent
  if (sent === null) {
    const again = draft.sendKey !== null
    const sending = draft.sendKey ?? { body: JSON.stringify(createBodyOf(ports.door, draft, ports.companyId)), key: (ports.mint ?? newIdempotencyKey)() }
    if (draft.sendKey === null) await keep({ ...draft, sendKey: sending })
    const made = await ports.create(JSON.parse(sending.body) as Readonly<Record<string, unknown>>, sending.key).catch(async (error: unknown) => {
      if (saysNotMade(error, again)) await keep({ ...draft, sendKey: null })
      throw error
    })
    sent = { id: made.id, number: made.number, lineOf: Object.fromEntries(draft.rows.flatMap((row, index) => (made.lineIds[index] === undefined ? [] : [[row.key, made.lineIds[index]]]))), amounts: [], files: [] }
    await keep({ ...draft, sent, sendKey: null })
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
