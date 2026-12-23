import type { Prisma } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { failureCodeOf } from '@nexus/factory-domain/email/mailbox'
import { returnedWhyOf } from '@nexus/factory-domain/email/returned'
import { normalizeAddress } from '@nexus/factory-domain/email/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { mayOnThread } from '../../threads/records'
import { contextOf, officeRecord, type RecordRef } from '../../threads/threads'
import type { PaperMail } from './contract'

/**
 * What became of the mail that carried a record's paper (GET /email/paper-mail/:recordType/:recordId), said beside its "sent": a quote, a
 * purchase order, a confirmation or a reminder is "sent" when its mail is queued, and that mail may wait for the mailbox or not go.
 *
 * Which mail: the one the record's own newest sending wrote down (its audit row's `outboundId`: every module that mails a paper keeps
 * it), never a word written on the record's thread. Null: its paper went by hand, or was never sent. For whoever reads the record's
 * thread; no address and no text in it.
 */
export async function paperMailOf(caller: CommandCaller, record: RecordRef): Promise<PaperMail | null> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return caller.withClient(async (client) => {
    const { scope } = await officeRecord(client, record)
    if (!mayOnThread(actorOf(context), THREADS_READ, record.type, scope)) throw new NotFoundError('Record not found.')
    const outboundId = await carriedBy(client, record)
    const mail = outboundId ? await client.emailOutbound.findUnique({ where: { id: outboundId }, select: { id: true, to: true, cc: true, bcc: true, status: true, bounceKind: true, failureCode: true, lastError: true, waitingFor: true, queuedAt: true, sentAt: true, failedAt: true, bouncedAt: true, complainedAt: true, withdrawnAt: true } }) : null
    if (!mail) return null
    const code = mail.status === 'FAILED' ? failureCodeOf(mail) : null
    const at = mail.withdrawnAt ?? mail.failedAt ?? mail.complainedAt ?? mail.bouncedAt ?? mail.sentAt ?? mail.queuedAt
    const back = returnedWhyOf(mail)
    // A full mailbox over there, or a refusal: it did not arrive either.
    const blocked = back === 'WRONG_ADDRESS' && (await client.suppression.count({ where: { address: { in: [...mail.to, ...mail.cc, ...mail.bcc].map(normalizeAddress) }, liftedAt: null } })) > 0
    return { id: mail.id, back, blocked, state: back && mail.status === 'SENT' ? 'CAME_BACK' : stateOf(mail.status, code, mail.waitingFor !== null), code, waitingFor: mail.waitingFor, at: toUtcIso(at) }
  })
}

const stateOf = (status: string, code: string | null, waits: boolean): PaperMail['state'] =>
  status === 'FAILED' ? (code === 'NOT_SURE' ? 'NOT_SURE' : 'NOT_GONE') : status === 'BOUNCED' || status === 'COMPLAINED' ? 'CAME_BACK' : status === 'WITHDRAWN' ? 'STOPPED' : status === 'QUEUED' && waits ? 'WAITS' : status === 'QUEUED' || status === 'SENDING' ? 'GOES' : 'WENT'

async function carriedBy(client: Prisma.TransactionClient, record: RecordRef): Promise<string | null> {
  const [row] = await client.$queryRaw<{ outboundId: string }[]>`
    SELECT "after"->>'outboundId' AS "outboundId" FROM "AuditLog"
     WHERE "recordType" = ${record.type} AND "recordId" = ${record.id}::uuid AND "after"->>'outboundId' IS NOT NULL
     ORDER BY "at" DESC, "id" DESC LIMIT 1`
  return row?.outboundId ?? null
}
