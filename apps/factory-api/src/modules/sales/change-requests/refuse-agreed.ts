import { PRODUCTION_BRAND_OVERRIDE } from '@nexus/factory-domain/production-brand/permissions'
import { saidAlways, DomainError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { pendingOverrideOf } from '../../../platform/approvals-out/office'
import { reverseInCommand } from '../../../platform/approvals-out/override-acts'
import { StepUpRequiredError } from '../../../platform/auth/office/account'
import { counterStateIn } from './counter'
import type { OfficeRequestRow } from './store'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 item 10): a request whose counter-offer the customer already said yes to, refused in ONE
 * step. The order moved on since; until now it took two: put the customer's yes back (POST /approvals-out/:id/reverse, hidden in
 * another window), then refuse. The two run in the refuse's own command — the yes put back with the same words the customer reads,
 * then the request refused — so both or none is kept.
 *
 * Putting a customer's yes back keeps the safeguards it has on its own route (platform/approvals-out/override.ts), all checked before
 * anything is written: production.brand.override over the company AND the customer, a fresh step-up, and — while the customer's "a
 * second person" switch is on — not here: one person never does both alone (the reversal is asked of a second person first, as today).
 */

type Row = Pick<OfficeRequestRow, 'companyId' | 'partyId' | 'counterApprovalId'>

export const REFUSE_AGREED_WORDS = Object.freeze({
  noRight: saidAlways('The customer said yes to our counter-offer. Refusing it now puts that yes back, which needs the right to override for customers (a production manager or an admin).', 'Il cliente ha detto sì alla nostra controproposta. Rifiutare adesso annulla quel sì: lo può fare un responsabile di produzione o un amministratore.'),
  secondPerson: saidAlways('This customer needs a second person to put its yes back: put the answer back first (its counter-offer in Today › Approvals); once granted, refuse the request.', 'Per annullare il sì di questo cliente serve una seconda persona: prima annulla la risposta in Oggi › Approvazioni, poi rifiuta la richiesta.'),
  pending: saidAlways('Putting the customer’s yes back waits for a second person already: see it in Today › Approvals.', 'Il sì del cliente aspetta già una seconda persona per essere annullato: guarda in Oggi › Approvazioni.'),
  changed: saidAlways('The customer’s answer to our counter-offer changed since you read it. Read it again.', 'La risposta del cliente alla nostra controproposta è cambiata mentre la leggevi. Rileggila.'),
})

/** May this person put the customer's yes back at all (what the views offer; the step-up and the second person come at the act). */
export const mayPutBack = (actor: Actor, row: Pick<Row, 'companyId' | 'partyId'>): boolean => can(actor, PRODUCTION_BRAND_OVERRIDE, { companyId: row.companyId, partyId: row.partyId })

/** No step-up was passed by the caller: refused as if there were none (fail closed). */
export const noStepUp = (): void => {
  throw new StepUpRequiredError()
}

/** Before the command: the agreed counter to put back with this refusal (its approval), or null when no yes stands. */
export async function agreedCounterToPutBack(caller: CommandCaller, actor: Actor, row: Row, stepUp: () => void): Promise<string | null> {
  const approvalId = row.counterApprovalId
  if (!approvalId || (await caller.withClient((client) => counterStateIn(client, row))) !== 'AGREED') return null
  if (!mayPutBack(actor, row)) throw new ForbiddenError(REFUSE_AGREED_WORDS.noRight)
  stepUp()
  const { fourEyes, pending } = await caller.withClient(async (client) => {
    const settings = await client.portalSettings.findUnique({ where: { id: row.partyId }, select: { partyId: true, overrideFourEyes: true } })
    return { fourEyes: settings !== null && settings.partyId === row.partyId && settings.overrideFourEyes, pending: await pendingOverrideOf(client, approvalId) }
  })
  if (pending) throw new DomainError('conflict', REFUSE_AGREED_WORDS.pending, [{ path: 'refusal/PENDING', message: REFUSE_AGREED_WORDS.pending }])
  if (fourEyes) throw new DomainError('conflict', REFUSE_AGREED_WORDS.secondPerson, [{ path: 'refusal/SECOND_PERSON', message: REFUSE_AGREED_WORDS.secondPerson }])
  return approvalId
}

/**
 * In the refuse's command, after its lock and checks: the yes put back when it stands — only the one checked before the command (a yes
 * that came since is never put back unchecked).
 */
export async function putBackAgreedInCommand(tools: CommandTools, row: Row, checked: string | null, actorId: string, reason: string): Promise<boolean> {
  if ((await counterStateIn(tools.tx, row)) !== 'AGREED') return false
  if (row.counterApprovalId === null || row.counterApprovalId !== checked) throw new DomainError('conflict', REFUSE_AGREED_WORDS.changed, [{ path: 'request/COUNTER_AGREED', message: REFUSE_AGREED_WORDS.changed }])
  await reverseInCommand(tools, { requestId: checked, reverserId: actorId, reason, grantedById: null, ask: null })
  return true
}
