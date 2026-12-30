import type { FactoryClient } from '@nexus/factory-db'
import { EMAIL_TRIAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { SALES_INQUIRIES_VIEW } from '@nexus/factory-domain/sales/inquiries/permissions'
import type { CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'

/**
 * WHOSE A RECEIVED MAIL IS, one rule for its text, its files (platform/files/record-scope.ts) and its acts: the customer (or supplier) of the
 * conversation it was put into or names, else of the request made from it, else its sender's. Nobody's while a stranger wrote it: it is for everybody
 * who sorts the company's mail, until somebody says whose it is.
 *
 * Who sorts mail and does not work for that customer sees that there is one (when it came, where it stands), and may pass it on: to a colleague who
 * does, or into another team inbox. Never who wrote it, its subject, its text, its files or its record.
 */

type Reader = FactoryClient | CommandTx

/** Each mail's customer, by the mail's id (null: nobody's yet; left out: there is no such mail). */
export async function partiesOfMails(client: Reader, ids: readonly string[]): Promise<Map<string, string | null>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const mails = await client.inboundEmail.findMany({ where: { id: { in: wanted } }, select: { id: true, senderPartyId: true, thread: { select: { partyId: true } } } })
  const made = new Map((await client.inquiry.findMany({ where: { sourceEmailId: { in: wanted } }, select: { sourceEmailId: true, partyId: true } })).map((row) => [row.sourceEmailId, row.partyId]))
  return new Map(mails.map((mail) => [mail.id, mail.thread?.partyId ?? made.get(mail.id) ?? mail.senderPartyId]))
}

/** Whether this person reads a mail of that customer (null: nobody's) that came to this company. */
export const readsMailOf = (context: OfficeContext, companyId: string | null, partyId: string | null): boolean => can(actorOf(context), EMAIL_TRIAGE, { companyId, partyId })

/** The mails among these (all of companies whose mail the person sorts) they do not read. */
export async function closedMails(client: Reader, context: OfficeContext, mails: readonly { readonly id: string; readonly companyId: string | null }[]): Promise<Set<string>> {
  const parties = await partiesOfMails(client, mails.map((mail) => mail.id))
  return new Set(mails.filter((mail) => !readsMailOf(context, mail.companyId, parties.get(mail.id) ?? null)).map((mail) => mail.id))
}

/**
 * Whether this person opens the files of a mail: who reads its text (they sort mail and look after its customer), or who reads the request that was made
 * from it, for a request shows its mail's files and keeps none of its own. A mail nobody finds any more: who sorts the company's mail.
 */
export async function opensMailFiles(client: Reader, actor: Actor, mail: { readonly recordId: string; readonly companyId?: string | null }): Promise<boolean> {
  const row = isUuid(mail.recordId) ? await client.inboundEmail.findUnique({ where: { id: mail.recordId }, select: { companyId: true } }) : null
  const partyId = row ? ((await partiesOfMails(client, [mail.recordId])).get(mail.recordId) ?? null) : null
  if (can(actor, EMAIL_TRIAGE, { companyId: row ? row.companyId : (mail.companyId ?? null), partyId })) return true
  const made = row ? await client.inquiry.findMany({ where: { sourceEmailId: mail.recordId }, select: { companyId: true, partyId: true } }) : []
  return made.some((request) => can(actor, SALES_INQUIRIES_VIEW, { companyId: request.companyId, partyId: request.partyId }))
}

export const CLOSED_MAIL_WORDS = Object.freeze({
  it: 'È un’email di un cliente che non segui: passala a un collega che lo segue.',
  en: 'This is a mail of a customer you do not look after: pass it on to a colleague who does.',
})

/** An act that needs the mail read first: refused in words for who does not read it. */
export async function assertReadsMail(client: Reader, context: OfficeContext, mail: { readonly id: string; readonly companyId: string | null }): Promise<void> {
  if ((await closedMails(client, context, [mail])).size > 0) throw new DomainError('forbidden', CLOSED_MAIL_WORDS.en, [{ path: 'refusal/MAIL_OF_ANOTHER', message: CLOSED_MAIL_WORDS.en, words: CLOSED_MAIL_WORDS }], { en: CLOSED_MAIL_WORDS.en, it: CLOSED_MAIL_WORDS.it })
}
