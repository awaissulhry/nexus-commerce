import { inWords, DomainError, ForbiddenError, NotFoundError, isDomainError } from '@nexus/factory-domain/core/errors'
import { can, grantsFor } from '@nexus/factory-domain/core/permissions'
import { formatDate } from '@nexus/factory-domain/documents/format'
import { PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PAYABLES_REMITTANCE_SWITCH } from '@nexus/factory-domain/payables/proposal/permissions'
import { supplierLanguageOf } from '@nexus/factory-domain/purchasing/orders'
import { copiesOf, routeMail } from '@nexus/factory-domain/purchasing/suppliers-depth/routing'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { sendEmail } from '../../../platform/email-out/outbound'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { stillOpenLocked, stillToTell, tellByHand, toldAfterAll } from '../../../platform/tasks/by-hand'
import { asPerson } from '../../purchasing/po-approvals/approved-send'
import { senderOf } from '../../purchasing/store'
import { officeOf, type Reader } from '../store'
import { remittanceTaskKeyOf } from './told'

/**
 * The remittance advice (B-W2b-403; PQ1:02 "the remittance advice goes through routeMail('REMITTANCE') (behind the company's
 * remittance switch, OFF)"; the Owner's rule of 11-13: every message that would go out by itself has a per-company switch,
 * OFF by default; factory-db PayablesSettings.remittanceMailOn, B-W2b-370). When a payment proposal is recorded paid, each
 * of its suppliers gets one mail naming the invoices paid, the day and the bank's reference — never an IBAN, and no amount
 * (the mail is kept on the invoice's thread, which office readers without the cost grain see) — to the contacts that
 * receive remittances (routeMail: by what they receive, else W1's INVOICES role), on the thread of its first invoice of the
 * proposal. Each supplier's mail is its own command (a mail that cannot go never undoes the payment), FAKE e-mail locally.
 * Nobody to write to, or the mail refused: a task for who recorded the payment (platform/tasks/by-hand.ts); once the supplier has a contact
 * the mail goes by itself and the task is done.
 *
 *   GET /payables/remittance/settings?companyId   payables.view: the switch as it holds (company row, tenant row, off), words
 *   PUT /payables/remittance/settings             payables.remittance.switch (the Owner's; turning it ON asks a fresh code):
 *                                                 { companyId | null, remittanceMailOn, version? } — the PayablesSettings row
 *                                                 (made when missing), payables_settings.changed
 */

export interface Remittance {
  readonly on: boolean
  readonly source: 'COMPANY' | 'TENANT' | 'NONE'
  readonly settingsId: string | null
  readonly version: number | null
  readonly words: { readonly en: string; readonly it: string }
}

const OFF_WORDS = { en: 'Remittance advices are off: suppliers are not e-mailed when they are paid (the Owner switches them on per company).', it: 'Gli avvisi di pagamento sono spenti: i fornitori non ricevono una mail quando sono pagati (li accende il titolare, per società).' }
const ON_WORDS = { en: 'Remittance advices are on: each supplier paid gets one mail naming its invoices, the day and the bank reference (never the bank details).', it: 'Gli avvisi di pagamento sono accesi: ogni fornitore pagato riceve una mail con le fatture, il giorno e il riferimento della banca (mai le coordinate).' }

/** The switch in force for a company (its row, else the tenant's, else off); companyId null: the tenant's row. */
export async function remittanceOf(db: Reader, companyId: string | null): Promise<Remittance> {
  const rows = await db.payablesSettings.findMany({ where: { OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] }, select: { id: true, companyId: true, version: true, remittanceMailOn: true } })
  const own = companyId ? rows.find((row) => row.companyId === companyId) : undefined
  const tenant = rows.find((row) => row.companyId === null)
  const row = own ?? tenant
  if (!row) return { on: false, source: 'NONE', settingsId: null, version: null, words: OFF_WORDS }
  return { on: row.remittanceMailOn, source: own ? 'COMPANY' : 'TENANT', settingsId: row.id, version: row.version, words: row.remittanceMailOn ? ON_WORDS : OFF_WORDS }
}

export interface RemittanceOutcome {
  readonly partyId: string
  readonly sent: boolean
  /** Why not: SWITCHED_OFF, NO_CONTACT (nobody receives remittances), NOT_SENT (the mail was refused: `words`). */
  readonly held: 'SWITCHED_OFF' | 'NO_CONTACT' | 'NOT_SENT' | null
  readonly emailId: string | null
  readonly recipients: number
  readonly words: string | null
}

const dayOf = (value: Date | null): string => (value === null ? '' : value.toISOString().slice(0, 10))

/** The mail's words in the supplier's language (no amount, no IBAN). */
function mailOf(language: 'it' | 'en', company: string, invoices: readonly { number: string; issueDate: Date }[], paidOn: string, reference: string) {
  const day = (value: string) => (value === '' ? '' : formatDate(value, language))
  const list = invoices.map((invoice) => `- ${invoice.number} (${day(dayOf(invoice.issueDate))})`).join('\n')
  const paid = day(paidOn)
  return language === 'it'
    ? { subject: `Abbiamo pagato le vostre fatture: ${paid}`, body: `Buongiorno,\n\nvi comunichiamo il pagamento delle fatture seguenti, con bonifico del ${paid} (riferimento banca: ${reference}):\n${list}\n\nCordiali saluti,\n${company}` }
    : { subject: `We paid your invoices: ${paid}`, body: `Hello,\n\nwe let you know that the invoices below were paid by bank transfer on ${paid} (bank reference: ${reference}):\n${list}\n\nKind regards,\n${company}` }
}

/** After a proposal is recorded paid: one remittance per supplier, while the company's switch is on. `onlyFor`: this supplier alone (asked again). */
export async function sendRemittances(caller: CommandCaller, proposalId: string, idempotencyKey?: string, onlyFor?: string): Promise<RemittanceOutcome[]> {
  const context = officeOf(caller)
  const facts = await caller.withClient(async (client) => {
    const proposal = await client.paymentProposal.findUniqueOrThrow({ where: { id: proposalId }, select: { id: true, companyId: true, company: { select: { legalName: true } }, lines: { select: { partyId: true, supplierInvoice: { select: { id: true, status: true, number: true, issueDate: true, dueDate: true, paidOn: true, paymentRef: true } } }, orderBy: { id: 'asc' } } } })
    return { proposal, switch: await remittanceOf(client, proposal.companyId) }
  })
  const bySupplier = new Map<string, { id: string; number: string; issueDate: Date; dueDate: Date | null; paidOn: Date | null; paymentRef: string | null; status: string }[]>()
  for (const line of facts.proposal.lines) if (onlyFor === undefined || line.partyId === onlyFor) bySupplier.set(line.partyId, [...(bySupplier.get(line.partyId) ?? []), line.supplierInvoice])
  const outcomes: RemittanceOutcome[] = []
  for (const [partyId, listed] of bySupplier) {
    const notDue = (tools: CommandTools, why: 'NOT_PAID' | 'TOLD') => tools.audit({ action: 'payables.proposals.remittanceNotDue', recordType: 'PaymentProposal', recordId: proposalId, companyId: facts.proposal.companyId, after: { partyId, why } })
    // Taken back meanwhile: it is not paid any more, and nobody is told that it is. (Only a mail that goes later meets this.)
    const invoices = listed.filter((invoice) => invoice.status === 'PAID')
    if (invoices.length === 0) {
      if (onlyFor !== undefined) await command(caller, { name: 'payables.proposals.remittanceNotDue', input: { proposalId, partyId } }, async (tools) => {
        notDue(tools, 'NOT_PAID')
        await toldAfterAll(tools, remittanceTaskKeyOf(proposalId, partyId), 'NOT_PAID')
        return { closed: true }
      })
      continue
    }
    if (!facts.switch.on) {
      outcomes.push({ partyId, sent: false, held: 'SWITCHED_OFF', emailId: null, recipients: 0, words: OFF_WORDS.en })
      continue
    }
    const ordered = [...invoices].sort((a, b) => dayOf(a.dueDate).localeCompare(dayOf(b.dueDate)) || a.number.localeCompare(b.number))
    const task = { key: remittanceTaskKeyOf(proposalId, partyId), companyId: facts.proposal.companyId, partyId, about: ordered.map((invoice) => invoice.number).join(', '), first: [context.actorId], permission: PAYABLES_VIEW } as const
    try {
      const { result } = await command(caller, { name: 'payables.proposals.remittance', idempotencyKey: idempotencyKey ? `${idempotencyKey}:remit:${partyId}` : undefined, input: { proposalId, partyId } }, async (tools) => {
        // Asked again: only while its task is open, looked at under its lock (two contacts saved at once send one mail).
        if (onlyFor !== undefined && !(await stillOpenLocked(tools, task.key))) {
          notDue(tools, 'TOLD')
          return { emailId: null, recipients: 0, over: true }
        }
        const party = await tools.tx.party.findUniqueOrThrow({ where: { id: partyId }, select: { language: true } })
        const contacts = await tools.tx.partyContact.findMany({ where: { partyId, status: 'ACTIVE', email: { not: null } }, select: { id: true, name: true, email: true, roles: true, receives: true, language: true, status: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
        const routing = routeMail('REMITTANCE', contacts)
        if (routing.contacts.length === 0) {
          tools.audit({ action: 'payables.proposals.remittanceHeld', recordType: 'PaymentProposal', recordId: proposalId, companyId: facts.proposal.companyId, after: { partyId, held: 'NO_CONTACT' } })
          await tellByHand(tools, { ...task, what: 'SUPPLIER_NO_ADDRESS' })
          return { emailId: null, recipients: 0 }
        }
        const to = routing.contacts[0]!
        const cc = copiesOf('REMITTANCE', contacts, to.email)
        const language = supplierLanguageOf(to.language, party.language)
        const paid = ordered[0]!
        const mail = mailOf(language, facts.proposal.company.legalName, ordered, dayOf(paid.paidOn), paid.paymentRef ?? '')
        const sent = await sendEmail(tools, { record: { type: 'SupplierInvoice', id: paid.id }, sender: await senderOf(tools.tx, context), to: [to.email!], cc, subject: mail.subject, body: mail.body, locale: language })
        tools.audit({ action: 'payables.proposals.remittance', recordType: 'PaymentProposal', recordId: proposalId, companyId: facts.proposal.companyId, after: { partyId, outboundId: sent.outbound.id, recipients: 1 + cc.length, invoices: ordered.length, by: routing.by } })
        await toldAfterAll(tools, task.key)
        return { emailId: sent.outbound.id, recipients: 1 + cc.length }
      })
      if ('over' in result) continue
      outcomes.push(result.emailId ? { partyId, sent: true, held: null, emailId: result.emailId, recipients: result.recipients, words: null } : { partyId, sent: false, held: 'NO_CONTACT', emailId: null, recipients: 0, words: 'No active contact with an e-mail receives remittance advices (nor has the INVOICES role).' })
    } catch (error) {
      // The payment stands; the mail did not go (no sender identity, a refused address …): said in words.
      if (!isDomainError(error)) throw error
      const why = error.message
      await command(caller, { name: 'payables.proposals.remittanceHeld', input: { proposalId, partyId } }, async (tools) => {
        tools.audit({ action: 'payables.proposals.remittanceHeld', recordType: 'PaymentProposal', recordId: proposalId, companyId: facts.proposal.companyId, after: { partyId, held: 'NOT_SENT', why } })
        return { taskId: await tellByHand(tools, { ...task, what: 'SUPPLIER_NOT_SENT', why }) }
      })
      outcomes.push({ partyId, sent: false, held: 'NOT_SENT', emailId: null, recipients: 0, words: error.message })
    }
  }
  return outcomes
}

/** How long after the payment the mail still makes sense by itself: later a person says it, or nobody. */
const AGAIN_FOR_MS = 14 * 86_400_000

/**
 * A supplier got a contact: the mails about its payments that found nobody go now, as the person who recorded the payment (their rights as they
 * are today). Only while the task that asks a person to tell them is open.
 */
export async function remittancesAgain(system: CommandCaller, partyId: string): Promise<number> {
  const now = serverClock.now()
  const wanted = await system.withClient(async (db) => {
    const held = await db.auditLog.findMany({ where: { action: 'payables.proposals.remittanceHeld', recordType: 'PaymentProposal', at: { gt: new Date(now.getTime() - AGAIN_FOR_MS) }, after: { path: ['partyId'], equals: partyId } }, select: { recordId: true, actorId: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
    const rows = [...new Map(held.flatMap((row) => (row.recordId && row.actorId ? [[row.recordId, { proposalId: row.recordId, payerId: row.actorId }] as const] : []))).values()]
    const open = await stillToTell(db, rows.map((row) => remittanceTaskKeyOf(row.proposalId, partyId)), new Date(now.getTime() - AGAIN_FOR_MS))
    return rows.filter((row) => open.has(remittanceTaskKeyOf(row.proposalId, partyId)))
  })
  let sent = 0
  for (const { proposalId, payerId } of wanted) {
    const outcomes = await sendRemittances(await asPerson(system, payerId, now), proposalId, undefined, partyId)
    sent += outcomes.filter((outcome) => outcome.sent).length
  }
  return sent
}

/** The worker's handler (background.ts W2B_394_HANDLERS). */
export function remittanceAgainHandler(): EventHandler {
  return defineHandler({
    name: 'payables.remittanceAgain',
    events: ['party.contacts_changed'],
    async handle(event, tools) {
      await remittancesAgain(tools.caller, (event.payload as { partyId: string }).partyId)
    },
  })
}

// ---- the Owner's switch ----------------------------------------------------------------------------------------------------

/** Over a company, or (null: the tenant-wide row) a grant over every company. */
const mayAt = (context: OfficeContext, permission: typeof PAYABLES_VIEW | typeof PAYABLES_REMITTANCE_SWITCH, companyId: string | null): boolean =>
  companyId === null ? grantsFor(actorOf(context), permission).some((grant) => grant.companies === 'all') : can(actorOf(context), permission, { companyId })

async function answerFor(db: Reader, context: OfficeContext, companyId: string | null) {
  return { companyId, ...(await remittanceOf(db, companyId)), mayChange: mayAt(context, PAYABLES_REMITTANCE_SWITCH, companyId) }
}

/** GET /payables/remittance/settings (payables.view). */
export async function getRemittanceSettings(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeOf(caller)
  const companyId = query.companyId ?? null
  if (companyId !== null && !can(actorOf(context), PAYABLES_VIEW, { companyId })) throw new NotFoundError('Company not found.')
  return caller.withClient(async (db) => {
    if (companyId !== null && !(await db.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
    return answerFor(db, context, companyId)
  })
}

/** PUT /payables/remittance/settings (payables.remittance.switch; turning it ON also asks a fresh code). */
export async function putRemittanceSettings(caller: CommandCaller, body: { readonly companyId: string | null; readonly remittanceMailOn: boolean; readonly version?: number | undefined }, stepUp: () => void, idempotencyKey?: string) {
  const context = officeOf(caller)
  if (!mayAt(context, PAYABLES_REMITTANCE_SWITCH, body.companyId)) throw new ForbiddenError(body.companyId === null ? 'The switch of every company is changed only by a role over every company.' : undefined, body.companyId === null ? 'Questo vale per tutte le società: lo cambia solo chi ha il permesso su tutte.' : undefined)
  const before = await caller.withClient((db) => remittanceOf(db, body.companyId))
  if (body.remittanceMailOn && !before.on) stepUp()
  await command(caller, { name: 'payables.remittanceSwitch', idempotencyKey, input: body }, async (tools) => {
    const id = body.companyId ?? context.tenantId
    if (body.companyId !== null && !(await tools.tx.company.findUnique({ where: { id: body.companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
    await tools.tx.$queryRaw`SELECT id FROM "PayablesSettings" WHERE id = ${id}::uuid FOR UPDATE`
    const existing = await tools.tx.payablesSettings.findUnique({ where: { id }, select: { id: true, version: true, remittanceMailOn: true } })
    if (existing && body.version !== undefined && body.version !== existing.version) throw new DomainError('conflict', `These settings changed since they were read; they are now at version ${existing.version}. Reload them and change them again.`, [{ path: 'body/version', ...inWords(`The current version is ${existing.version}.`, `La versione di adesso è ${existing.version}.`) }], { en: `These settings changed since they were read; they are now at version ${existing.version}. Reload them and change them again.`, it: `Qualcuno ha cambiato queste impostazioni proprio ora (versione ${existing.version}): apri di nuovo la pagina e riprova.` })
    if (existing && existing.remittanceMailOn === body.remittanceMailOn) {
      tools.audit({ action: 'payables.remittanceSwitch', recordType: 'PayablesSettings', recordId: id, companyId: body.companyId, after: { remittanceMailOn: body.remittanceMailOn, unchanged: true } })
      return { id }
    }
    if (existing) await tools.tx.payablesSettings.update({ where: { id }, data: { remittanceMailOn: body.remittanceMailOn, version: existing.version + 1, updatedAt: tools.now }, select: { id: true } })
    else await tools.tx.payablesSettings.create({ data: { id, companyId: body.companyId, remittanceMailOn: body.remittanceMailOn, createdAt: tools.now, updatedAt: tools.now, createdById: context.actorId }, select: { id: true } })
    tools.audit({ action: 'payables.remittanceSwitch', recordType: 'PayablesSettings', recordId: id, companyId: body.companyId, before: existing ? { remittanceMailOn: existing.remittanceMailOn } : null, after: { remittanceMailOn: body.remittanceMailOn } })
    tools.emit({ type: 'payables_settings.changed', subject: id, companyId: body.companyId, payload: { settingsId: id, companyId: body.companyId, fields: ['remittanceMailOn'], created: !existing } })
    return { id }
  })
  return caller.withClient((db) => answerFor(db, context, body.companyId))
}
