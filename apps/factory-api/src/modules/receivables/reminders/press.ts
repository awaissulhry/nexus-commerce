import type { Prisma } from '@nexus/factory-db'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { RECEIVABLES_REMINDERS_APPROVE, RECEIVABLES_VIEW } from '@nexus/factory-domain/receivables/permissions'
import { holdChecks, mayLeave } from '@nexus/factory-domain/receivables/reminders'
import type { CommandCaller } from '../../../core/command'
import { companyMailReady } from '../../../platform/email-out/outbound'
import { passChecks } from '../../../platform/overrides/overrides'
import { MailNotSentError } from '../../invoicing/presses/mail'
import { answerOf, askEach, type PressLog } from '../../invoicing/presses/ask'
import { insertPress } from '../../invoicing/presses/store'
import { holdsNow } from '../reminders'
import { invoiceContactsOf, lockCustomer, lockReminder, officeReminder, receivablesCommand, refused, settingsFor, tenantIdOf } from '../store'

/**
 * "Send the reminder" (receivables.reminders.approve): the press waits some seconds on the server and can be taken back; then the worker
 * approves the reminder with the person's text and sends it, in their name (../../invoicing/presses/go.ts). A mail only: a call is written
 * down by who made it, a letter is printed. What can be known now is said now: no address, no mailbox, reminders switched off, and all that
 * holds it (money that may pay it, "I paid", a dispute …). The same is asked again when it goes.
 */
export interface ReminderAsk {
  readonly items: readonly { readonly id: string; readonly version: number; readonly subject?: string | undefined; readonly body?: string | undefined }[]
  /** "Send it anyway", with why: only for the holds a person may pass (factory-domain HOLDS_WITH_REASON). */
  readonly override?: OverrideInput | undefined
}

async function askOne(caller: CommandCaller, item: ReminderAsk['items'][number], override: OverrideInput | undefined, goesAt: Date, idempotencyKey: string | undefined): Promise<string> {
  await officeReminder(caller, item.id, RECEIVABLES_VIEW, RECEIVABLES_REMINDERS_APPROVE)
  const { result } = await receivablesCommand(caller, { name: 'receivables.askSend', idempotencyKey, input: { ...item, ...(override ? { override } : {}) } }, async (tools) => {
    const seen = await tools.tx.paymentReminder.findUniqueOrThrow({ where: { id: item.id }, select: { companyId: true, partyId: true } })
    await lockCustomer(tools.tx, tenantIdOf(tools.context), seen)
    const row = await lockReminder(tools.tx, item.id, item.version, 'body/version')
    if (row.status !== 'PREPARED') throw refused(row.status === 'APPROVED' ? 'NOT_PREPARED' : 'FINAL')
    if (row.action !== 'EMAIL') throw refused('NO_TEXT')
    if (!mayLeave((await settingsFor(tools.tx, row.companyId)).remindersEnabled, row.createdById !== null)) throw refused('SWITCHED_OFF')
    if ((await invoiceContactsOf(tools.tx, row.partyId)).length === 0) throw refused('NO_CONTACT')
    if (!(await companyMailReady(tools.tx, row.companyId))) throw new MailNotSentError('NO_MAILBOX')
    await passChecks(tools, holdChecks(await holdsNow(tools.tx, tools.context, row)), override)
    const asked = { mail: true, ...(override ? { override } : {}), ...(item.subject ? { subject: item.subject } : {}), ...(item.body ? { body: item.body } : {}) }
    return { pressId: await insertPress(tools, goesAt, { companyId: row.companyId, partyId: row.partyId, kind: 'REMINDER_SEND', recordId: row.id, recordVersion: row.version, madeRecord: false, asked: asked as unknown as Prisma.InputJsonObject }) }
  })
  return result.pressId
}

/** POST /invoicing/presses/reminders: one or several ("Look and send 2 reminders"), each its own. */
export async function askReminders(caller: CommandCaller, body: ReminderAsk, idempotencyKey?: string, log?: PressLog) {
  return answerOf(caller, await askEach(body.items, (index, goesAt) => askOne(caller, body.items[index]!, body.override, goesAt, idempotencyKey ? `${idempotencyKey}:${index}` : undefined), log))
}
