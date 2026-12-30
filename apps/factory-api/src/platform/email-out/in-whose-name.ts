import type { FactoryClient } from '@nexus/factory-db'
import { EMAIL_SEND } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { said, DomainError } from '@nexus/factory-domain/core/errors'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { identityReady } from '@nexus/factory-domain/email/rules'
import type { CommandTx } from '../../core/command'
import type { OfficeContext } from '../../core/context'
import { actorOf } from '../../core/context'
import { heldRolesOf } from '../auth/roles/access'

/**
 * Whose name stands on a mail to a customer that ALL companies share. Such a conversation belongs to no company, so each mail in it goes
 * in the name of ONE:
 *
 *   goes on    an answer to a mail of ours, its correction, and an answer to what the customer wrote back to it: the company that mail went
 *              from, whatever page is open. (What the customer answered says which: its In-Reply-To, else the last of its References we know.)
 *   else       the company the person works in now, the one the page names
 *
 * Nobody writes in the name of a company where they may not send mail; a paper of one company never goes under another's name. The page says
 * all of it before the press (GET …/emails `companies`, `goesOn`), a refusal says it in words, and then nothing is written.
 */

type Db = FactoryClient | CommandTx

/** So many mails of one conversation are looked at, newest first. */
const MOST = 500
const nameOf = (company: { readonly legalName: string; readonly tradeName: string | null } | null | undefined): string => company?.tradeName?.trim() || company?.legalName || ''

/** In whose name an answer to a message of this conversation goes on: by message. A message nobody can tell it of is missing. */
export async function goesOnIn(db: Db, threadId: string, messageId?: string): Promise<ReadonlyMap<string, string>> {
  const which = messageId ?? { not: null }
  const goes = new Map<string, string>()
  const ours = await db.emailOutbound.findMany({ where: { threadId, messageId: which }, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }], take: MOST, select: { messageId: true, companyId: true } })
  for (const mail of ours) goes.set(mail.messageId!, mail.companyId)
  const theirs = await db.inboundEmail.findMany({ where: { threadId, messageId: which }, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: MOST, select: { messageId: true, inReplyTo: true, referenceIds: true } })
  const answers = theirs.map((mail) => ({ messageId: mail.messageId!, to: [...(mail.inReplyTo ? [mail.inReplyTo] : []), ...[...mail.referenceIds].reverse()] }))
  const asked = [...new Set(answers.flatMap((answer) => answer.to))]
  if (asked.length === 0) return goes
  const known = new Map((await db.emailOutbound.findMany({ where: { emailMessageId: { in: asked } }, select: { emailMessageId: true, companyId: true } })).map((mail) => [mail.emailMessageId, mail.companyId]))
  for (const { messageId: id, to } of answers) {
    const first = to.find((one) => known.has(one))
    if (first !== undefined) goes.set(id, known.get(first)!)
  }
  return goes
}

/** Up to three people of the office who may send mail for this company, by name. */
async function whoMaySend(db: Db, tenantId: string, companyId: string, partyId: string | null, now: Date): Promise<string[]> {
  const users = await db.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: MOST, select: { id: true, displayName: true } })
  const held = await heldRolesOf(db, users.map((user) => user.id), now)
  const names: string[] = []
  for (const user of users) {
    // Two-factor taken as proved: they prove it when they sign in.
    const actor: Actor = { audience: 'office', tenantId, userId: user.id, grants: sessionGrants({ requireMfa: false }, held.get(user.id) ?? [], true) }
    if (can(actor, EMAIL_SEND, { companyId, partyId })) names.push(user.displayName)
    if (names.length === 3) break
  }
  return names
}

export interface MailNames {
  readonly goesOn: { messageId: string; companyId: string }[]
  readonly companies: { id: string; name: string; from: string | null; mayWrite: boolean; who: string[] }[]
}
export const noNames = (): MailNames => ({ goesOn: [], companies: [] })

/** What the page says before the press: the companies a mail of this conversation can go from (this page's first), and where each answer goes on. */
export async function mailNamesOf(db: Db, context: OfficeContext, conversation: { readonly threadId: string | null; readonly partyId: string | null }, now: Date): Promise<MailNames> {
  const goes = conversation.threadId === null ? new Map<string, string>() : await goesOnIn(db, conversation.threadId)
  const ids = [...new Set([...(context.companyId ? [context.companyId] : []), ...goes.values()])]
  if (ids.length === 0) return noNames()
  const [companies, senders] = await Promise.all([
    db.company.findMany({ where: { id: { in: ids } }, select: { id: true, legalName: true, tradeName: true } }),
    db.emailIdentity.findMany({ where: { companyId: { in: ids }, kind: 'CONVERSATION', isDefault: true, status: 'ACTIVE' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { companyId: true, fromAddress: true, status: true, verificationStatus: true, dkimStatus: true } }),
  ])
  const from = new Map(senders.filter((sender) => identityReady(sender)).map((sender) => [sender.companyId, sender.fromAddress]))
  const actor = actorOf(context)
  const said: MailNames['companies'] = []
  for (const id of ids) {
    const company = companies.find((row) => row.id === id)
    if (!company) continue
    const mayWrite = can(actor, EMAIL_SEND, { companyId: id, partyId: conversation.partyId })
    said.push({ id, name: nameOf(company), from: from.get(id) ?? null, mayWrite, who: mayWrite ? [] : await whoMaySend(db, context.tenantId, id, conversation.partyId, now) })
  }
  return { goesOn: [...goes].map(([messageId, companyId]) => ({ messageId, companyId })), companies: said }
}

/** The files that are papers of another company than the one the mail goes from. */
export async function assertOwnPapers(tx: CommandTx, fileIds: readonly string[], companyId: string): Promise<void> {
  if (fileIds.length === 0) return
  const files = new Map((await tx.storedFile.findMany({ where: { id: { in: [...fileIds] } }, select: { id: true, companyId: true } })).map((file) => [file.id, file.companyId]))
  const others = fileIds.flatMap((id, index) => {
    const of = files.get(id) ?? null
    return of !== null && of !== companyId ? [{ index, of }] : []
  })
  if (others.length === 0) return
  const names = new Map((await tx.company.findMany({ where: { id: { in: [companyId, others[0]!.of] } }, select: { id: true, legalName: true, tradeName: true } })).map((company) => [company.id, nameOf(company)]))
  const theirs = names.get(others[0]!.of) ?? ''
  const words = said(`This is a paper of ${theirs}, and the mail goes from ${names.get(companyId) ?? ''}. Open the customer under ${theirs} to send it.`, `Questo è un documento di ${theirs}, e l’e-mail parte da ${names.get(companyId) ?? ''}. Per inviarlo apri il cliente sotto ${theirs}.`)
  throw new DomainError('conflict', words, [{ path: 'refusal/OTHER_COMPANY_PAPER', message: words }, ...others.map(({ index }) => ({ path: `body/attachments/${index}`, message: words }))])
}

/** May this person send mail in the name of the company it goes from? The right at another company is not enough. */
export async function assertMaySendAs(tx: CommandTx, context: OfficeContext, companyId: string, partyId: string | null, now: Date): Promise<void> {
  if (can(actorOf(context), EMAIL_SEND, { companyId, partyId })) return
  const who = await whoMaySend(tx, context.tenantId, companyId, partyId, now)
  const company = nameOf(await tx.company.findUnique({ where: { id: companyId }, select: { legalName: true, tradeName: true } }))
  const words = said(
    `This mail goes in the name of ${company}, and your role may not send mail for it. ${who.length > 0 ? `Who may: ${who.join(', ')}.` : 'Ask the Owner.'}`,
    `Questa e-mail parte a nome di ${company}, e il tuo ruolo non può inviare per lei. ${who.length > 0 ? `Può farlo: ${who.join(', ')}.` : 'Chiedi al titolare.'}`,
  )
  throw new DomainError('forbidden', words, [{ path: 'refusal/NOT_THIS_COMPANY', message: words }])
}
