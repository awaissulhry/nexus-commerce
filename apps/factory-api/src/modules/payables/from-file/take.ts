import { DomainError, ForbiddenError, isDomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, reachesEveryParty } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { dayWords, PERIOD_LOCK_OVERRIDE_REASON } from '@nexus/factory-domain/accounting/periods'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import type { FileState, StaysOut } from '@nexus/factory-domain/payables/from-file/rules'
import { asHere, saysOther, type SaysOther } from '@nexus/factory-domain/payables/from-file/same'
import { sameTaxId, type ReceivedDocument, type ReceivedParty } from '@nexus/factory-domain/payables/fatturapa'
import { PAYABLES_MANAGE } from '@nexus/factory-domain/payables/permissions'
import { PAYABLES_LIMITS } from '@nexus/factory-domain/payables/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { companyDay } from '../../../core/zones'
import { whoMay } from '../../../platform/auth/roles/who'
import { recordGeneratedFile } from '../../../platform/files/files'
import { honourPeriodLocks, PeriodLockedError, periodLockPreview, SoftLockedError } from '../../accounting/period-guard'
import { voidInvoice } from '../invoices'
import { candidatesOf, preparePdf, prepareSigned, prepareXml, supplierOfXml, writeBody } from '../sdi'
import { asSystem, officeInvoice, officeOf, RECORD, type Reader } from '../store'
import { mayTakeBack, takeNumbersBack, type Given, type MaybeOurs } from '../to-pay/is-it-yours'
import { senderAsSupplier, senderKnown } from '../to-pay/new-suppliers'
import { liveOf } from './beside'
import { filesRead, type FileRead, type FileSent } from './files'

/**
 * Suppliers' e-invoices from their FILES (.xml, .p7m, a ZIP of the accountant's): for a company that has no link to the tax office yet, and for
 * the one invoice somebody sent by mail. The file is read as the tax office's own delivery is, its lines find their orders the same way, and its
 * XML is kept with it. What is different: a person brought it, so another person says yes to it, and it can be cancelled again.
 *
 * Looked at first: every file with what it is, or why it stays out; nothing is written. Taken with one press: each file by itself, so one that
 * cannot come in holds up nobody; a sender nobody typed in yet becomes a supplier with the same press. A file that was taken before changes nothing.
 */

/** Papers a company makes itself for something it bought: the supplier's own invoice is the bill, this one is not to be paid. */
const MADE_BY_THE_BUYER: ReadonlySet<string> = new Set(['TD16', 'TD17', 'TD18', 'TD19', 'TD21', 'TD27', 'TD28'])

interface Party {
  readonly id: string
  readonly currency: string
}
interface Look {
  readonly file: FileRead
  readonly state: FileState
  readonly why: string | null
  readonly who: string | null
  readonly party: Party | null
  readonly known: { readonly id: string; readonly name: string } | null
  /** A supplier of ours without a tax number who may be the sender: the window asks. */
  readonly maybe: MaybeOurs | null
  /** What a yes wrote on them with this file: for the way back. */
  readonly given?: Given | null
  readonly documents: readonly { readonly document: ReceivedDocument; readonly id: string | null }[]
}
interface Asked {
  readonly companyId: string
  readonly files: readonly FileSent[]
}
interface Rights {
  readonly everySupplier: boolean
  readonly addsSuppliers: boolean
}

function rightsAt(caller: CommandCaller, companyId: string): Rights {
  const actor = actorOf(officeOf(caller))
  if (!can(actor, PAYABLES_MANAGE, { companyId })) throw new ForbiddenError()
  // Who is told of some suppliers only is not told that another one is there already: they add nobody.
  const everySupplier = reachesEveryParty(actor, PAYABLES_MANAGE, { companyId })
  return { everySupplier, addsSuppliers: everySupplier && can(actor, PARTIES_MANAGE, { companyId }) }
}

const taxOf = (sender: ReceivedParty): string => (sender.vatNumber ?? sender.fiscalCode ?? sender.name ?? '').toUpperCase()
/** All that one sender sent with this press: one of the files may name our order. */
const documentsOf = (files: readonly FileRead[], sender: ReceivedParty): ReceivedDocument[] => files.flatMap((file) => (file.read && taxOf(file.read.supplier) === taxOf(sender) ? file.read.documents : []))
/** The invoice with this number and day that is here, and whether it says the same (null) or what else. */
async function standing(db: Reader, companyId: string, partyId: string, document: ReceivedDocument): Promise<{ readonly id: string; readonly other: SaysOther | null } | null> {
  const here = await liveOf(db, companyId, partyId, document)
  return here ? { id: here.id, other: saysOther({ ...here, fromXml: here.xmlFileId !== null || here.source === 'SDI' }, document) } : null
}

/** What is not right with one of its documents, whoever sent it. */
function documentProblem(documents: readonly ReceivedDocument[], today: string): StaysOut | null {
  if (documents.some((document) => MADE_BY_THE_BUYER.has(document.docType))) return 'SELF_INVOICE'
  if (documents.some((document) => document.netTotal < 0 || document.vatTotal < 0 || document.grossTotal < 0)) return 'NEGATIVE'
  if (documents.some((document) => document.lines.length > PAYABLES_LIMITS.lines)) return 'TOO_MANY_LINES'
  if (documents.some((document) => document.issueDate > today)) return 'FUTURE'
  return new Set(documents.map((document) => `${document.number}|${document.issueDate}`)).size === documents.length ? null : 'SAME_TWICE'
}

async function looksAt(caller: CommandCaller, input: Asked): Promise<{ looks: Look[]; rights: Rights; today: string }> {
  const rights = rightsAt(caller, input.companyId)
  const actor = actorOf(officeOf(caller))
  const files = filesRead(input.files)
  const { company, today } = await caller.withClient(async (db) => ({
    company: await db.company.findUnique({ where: { id: input.companyId }, select: { vatNumber: true, fiscalCode: true } }),
    today: await companyDay(db, input.companyId, serverClock.now()),
  }))
  if (!company) throw new NotFoundError('Company not found.')
  const us = (party: ReceivedParty): boolean =>
    [company.vatNumber, company.fiscalCode].some((ours) => sameTaxId(ours, party.vatNumber) || sameTaxId(ours, party.vatCode) || sameTaxId(ours, party.fiscalCode))
  /** Read once a sender: a month of one supplier is many files. */
  const senders = new Map<string, Promise<Pick<Look, 'party' | 'known' | 'maybe' | 'why' | 'who'>>>()
  const senderOf = async (file: FileRead): Promise<Pick<Look, 'party' | 'known' | 'maybe' | 'why' | 'who'>> => {
    const sender = file.read!.supplier
    const no = (why: string, who: string | null = null) => ({ party: null, known: null, maybe: null, why, who })
    return asSystem(caller).withClient(async (db) => {
      const found = await supplierOfXml(db, input.companyId, file.read!)
      if ('id' in found) return can(actor, PAYABLES_MANAGE, { companyId: input.companyId, partyId: found.id }) ? { party: found, known: null, maybe: null, why: null, who: null } : no('NOT_YOURS')
      if (!rights.everySupplier) return no('NOT_YOURS')
      if (found.code !== 'SUPPLIER_UNKNOWN') return no('TWO_SUPPLIERS', sender.name)
      const { known, maybe, problem } = await senderKnown(db, actor, input.companyId, sender, documentsOf(files, sender), today)
      if (problem) return no(problem, known?.name ?? sender.name)
      return rights.addsSuppliers ? { party: null, known: known ? { id: known.id, name: known.name } : null, maybe, why: null, who: null } : no('NEW_NOT_YOU')
    })
  }
  /** The same invoice in two files of one press: the first one comes in; one of the same number that says something else stays out. */
  const taken = new Map<string, ReceivedDocument>()
  const looks: Look[] = []
  for (const file of files) {
    const documents = (file.read?.documents ?? []).map((document) => ({ document, id: null as string | null }))
    const no = (why: string, who: string | null = null): Look => ({ file, state: 'NO', why, who, party: null, known: null, maybe: null, documents })
    if (!file.read) {
      looks.push({ ...no(file.why!), state: file.why === 'NOTICE' ? 'NOTICE' : 'NO' })
      continue
    }
    const { supplier: sender, buyer } = file.read
    if (us(sender)) looks.push(no('OURS', buyer.name))
    else if (!us(buyer)) looks.push(no('OTHER_ADDRESSEE', buyer.name))
    else {
      const wrong = documentProblem(file.read.documents, today)
      if (wrong) {
        looks.push(no(wrong))
        continue
      }
      const tax = taxOf(sender)
      if (!senders.has(tax)) senders.set(tax, senderOf(file))
      const who = await senders.get(tax)!
      if (who.why) {
        looks.push(no(who.why, who.who))
        continue
      }
      let open = 0
      let other: SaysOther | null = null
      const markOf = (document: ReceivedDocument): string => `${tax}|${document.number}|${document.issueDate}`
      for (const entry of documents) {
        const here = who.party ? await caller.withClient((db) => standing(db, input.companyId, who.party!.id, entry.document)) : null
        const before = taken.get(markOf(entry.document))
        entry.id = here?.id ?? null
        other ??= here ? here.other : before ? saysOther(asHere(before), entry.document) : null
        if (!here && !before) open++
      }
      if (other) {
        looks.push({ ...no(other), party: who.party })
        continue
      }
      for (const { document } of documents) if (!taken.has(markOf(document))) taken.set(markOf(document), document)
      looks.push({ file, state: open === 0 ? 'HERE' : who.party ? 'READY' : 'NEW', why: null, who: null, party: who.party, known: who.known, maybe: who.maybe, documents })
    }
  }
  return { looks, rights, today }
}

async function answerOf(caller: CommandCaller, companyId: string, looks: readonly Look[], rights: Rights) {
  const asks = looks.some((look) => look.why === 'NEW_NOT_YOU')
  const who = asks ? ((await caller.withClient((db) => whoMay(db, [PARTIES_MANAGE], companyId, serverClock.now(), PAYABLES_MANAGE))).get(PARTIES_MANAGE) ?? []).map((person) => person.name) : []
  return {
    rows: looks.map((look) => ({
      key: look.file.key,
      name: look.file.name,
      zip: look.file.zip,
      state: look.state,
      why: look.why,
      who: look.who,
      sender: look.file.read ? { name: look.file.read.supplier.name, taxNumber: look.file.read.supplier.vatNumber ?? look.file.read.supplier.fiscalCode } : null,
      known: look.known,
      maybe: look.maybe,
      given: look.given ?? null,
      // Whose it is not, its sums are nobody's here.
      invoices: look.why === 'OTHER_ADDRESSEE' || look.why === 'NOT_YOURS' ? [] : look.documents.map(({ document, id }) => ({ id, number: document.number, day: document.issueDate, kind: document.kind, amount: asMoney('cost', document.grossTotal), currency: document.currency, dueDate: document.dueDate })),
    })),
    addsSuppliers: rights.addsSuppliers,
    who,
  }
}

/** POST /payables/invoice-files/look (payables.manage): every file with what it is; nothing is written. */
export async function lookAtFiles(caller: CommandCaller, input: Asked) {
  const { looks, rights } = await looksAt(caller, input)
  return answerOf(caller, input.companyId, looks, rights)
}

interface TakeInput extends Asked {
  readonly receivedOn?: string | undefined
  readonly without?: readonly string[] | undefined
  /** "Is it yours?", answered on one file of a sender: who it is, or null: somebody else. */
  readonly ours?: readonly { readonly key: string; readonly partyId: string | null }[] | undefined
  readonly periodLockOverride?: PeriodLockOverride | undefined
}

/** POST /payables/invoice-files (payables.manage; a new sender: parties.manage too): what can come in comes in, each file by itself. */
export async function takeFiles(caller: CommandCaller, input: TakeInput, idempotencyKey: string) {
  const { looks, rights, today } = await looksAt(caller, input)
  const day = input.receivedOn && input.receivedOn < today ? input.receivedOn : today
  const without = new Set(input.without ?? [])
  const said = new Map((input.ours ?? []).flatMap((answer) => looks.filter((look) => look.file.key === answer.key && look.file.read).map((look) => [taxOf(look.file.read!.supplier), answer.partyId] as const)))
  /** Added with this press: their next file finds them. */
  const added = new Map<string, Party>()
  const out: Look[] = []
  for (const look of looks) {
    if ((look.state !== 'READY' && look.state !== 'NEW') || without.has(look.file.key)) {
      if (!without.has(look.file.key)) out.push(look)
      continue
    }
    const sender = look.file.read!.supplier
    // A month that is closed is said before a new supplier is added: who then leaves the window leaves nobody behind.
    const closed = look.party === null ? await monthClosed(caller, input, look, day) : null
    if (closed) {
      out.push({ ...look, state: 'NO', why: closed, who: sender.name })
      continue
    }
    let given: Given | null = null
    try {
      let party = look.party ?? added.get(taxOf(sender)) ?? null
      if (!party) {
        const currency = look.file.read!.documents[0]!.currency
        const { result } = await command(caller, { name: 'payables.addNewSupplier', idempotencyKey: `${idempotencyKey}:s:${look.file.key.slice(0, 24)}`, input: { companyId: input.companyId, tax: taxOf(sender), file: look.file.key, ours: said.get(taxOf(sender)) } }, (tools) =>
          senderAsSupplier(tools, { companyId: input.companyId, sender, currency, today, from: look.file.name, documents: documentsOf(looks.map((one) => one.file), sender), ours: said.get(taxOf(sender)) }),
        )
        given = result.given
        party = { id: result.id, currency }
        added.set(taxOf(sender), party)
      }
      const came = await takeOne(caller, { companyId: input.companyId, party, look, day, lock: input.periodLockOverride }, `${idempotencyKey}:f:${look.file.key.slice(0, 24)}`)
      out.push({ ...look, party, given, state: came.length > 0 ? 'IN' : 'HERE', documents: look.documents.map((entry) => ({ ...entry, id: came.find((one) => one.number === entry.document.number && one.day === entry.document.issueDate)?.id ?? entry.id })) })
    } catch (error) {
      // Another door brought the same number in this very moment (somebody typed it, the tax office handed it over): it is here.
      if ((error as { code?: unknown } | null)?.code === 'P2002') {
        const party = look.party ?? added.get(taxOf(sender))
        let other: SaysOther | null = null
        for (const { document } of look.documents) if (party) other ??= (await caller.withClient((db) => standing(db, input.companyId, party.id, document)))?.other ?? null
        out.push(other ? { ...look, given, state: 'NO', why: other, who: sender.name } : { ...look, given, state: 'HERE' })
        continue
      }
      if (!isDomainError(error)) throw error
      const refusal = error.issues?.map((issue) => /^refusal\/(.+)$/.exec(issue.path)?.[1]).find(Boolean)
      out.push({ ...look, given, state: 'NO', why: error instanceof SoftLockedError ? 'SOFT_LOCKED' : error instanceof PeriodLockedError ? 'PERIOD_LOCKED' : (refusal ?? 'OTHER'), who: refusal === 'OURS_NOT_YOU' ? (look.maybe?.name ?? sender.name) : sender.name })
    }
  }
  return answerOf(caller, input.companyId, out, rights)
}

/** Nobody got it before it was written. */
const cameOn = (day: string, document: ReceivedDocument): string => (day < document.issueDate ? document.issueDate : day)
/** Whether the month its invoices would go into is closed: for good, or softly and nobody said why yet. The press itself looks again under its locks. */
async function monthClosed(caller: CommandCaller, input: TakeInput, look: Look, day: string): Promise<'SOFT_LOCKED' | 'PERIOD_LOCKED' | null> {
  const reason = input.periodLockOverride?.reason.trim() ?? ''
  const said = reason.length >= PERIOD_LOCK_OVERRIDE_REASON.min && reason.length <= PERIOD_LOCK_OVERRIDE_REASON.max
  let soft = false
  for (const { document } of look.documents) {
    const lock = await caller.withClient((db) => periodLockPreview(db, { companyId: input.companyId, day: cameOn(day, document), refused: '' }))
    if (lock?.level === 'HARD') return 'PERIOD_LOCKED'
    if (lock && !said) soft = true
  }
  return soft ? 'SOFT_LOCKED' : null
}

/** One file, in one command: every invoice in it that is not here yet. */
async function takeOne(caller: CommandCaller, input: { readonly companyId: string; readonly party: Party; readonly look: Look; readonly day: string; readonly lock: PeriodLockOverride | undefined }, key: string): Promise<{ id: string; number: string; day: string }[]> {
  const { companyId, party, look } = input
  const system = asSystem(caller)
  const file = look.file
  const open = look.documents.filter((entry) => entry.id === null).map((entry) => ({ invoiceId: newId(), document: entry.document }))
  const pdfs = new Map<string, Awaited<ReturnType<typeof preparePdf>>>()
  for (const body of open) pdfs.set(body.invoiceId, await preparePdf(system, companyId, body.invoiceId, body.document))
  const record = { type: RECORD, id: open[0]!.invoiceId }
  const xml = await prepareXml(system, companyId, record, { fileName: file.name, xml: file.xml! })
  const signed = file.signed ? await prepareSigned(system, companyId, record, { fileName: file.name, bytes: file.signed }) : null
  const candidates = new Map<string, Awaited<ReturnType<typeof candidatesOf>>>()
  for (const currency of new Set(open.map((body) => body.document.currency))) candidates.set(currency, await system.withClient((db) => candidatesOf(db, companyId, party.id, currency)))

  const { result } = await command(caller, { name: 'payables.takeFile', idempotencyKey: key, input: { companyId, partyId: party.id, file: file.key, day: input.day, lock: input.lock ?? null } }, async (tools) => {
    const { tx, context } = tools
    const by = 'actorId' in context ? context.actorId : null
    // Two people with the same file at the same moment: the second one finds it here.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.payables.from-file', ${companyId}::text, ${party.id}::text), 0))`
    const bodies: typeof open = []
    let here: string | null = null
    for (const body of open) {
      const found = await standing(tx, companyId, party.id, body.document)
      if (found?.other) throw new DomainError('conflict', `Invoice ${body.document.number} is here already and says something else.`, [{ path: `refusal/${found.other}`, message: 'says something else' }], { en: `Invoice ${body.document.number} is here already and says something else.`, it: `La fattura ${body.document.number} è già qui, e dice altro.` })
      if (found) here ??= found.id
      else bodies.push(body)
    }
    if (bodies.length === 0) {
      tools.audit({ action: 'payables.fileHere', recordType: RECORD, recordId: here!, companyId, after: { fileName: file.name, changed: false } })
      return []
    }
    await honourPeriodLocks(tools, bodies.map(({ invoiceId, document }) => ({ companyId, day: cameOn(input.day, document), refused: `supplier invoice ${document.number} received on ${dayWords(cameOn(input.day, document))} is not registered`, path: 'body/receivedOn', record: { type: RECORD, id: invoiceId } })), input.lock)
    const xmlFile = await recordGeneratedFile(tools, xml, { details: { file: 'FatturaPA XML from a file', name: file.name, invoices: bodies.length } })
    if (signed) await recordGeneratedFile(tools, signed, { details: { file: 'the signed file as it came', name: file.name } })
    const came: { id: string; number: string; day: string }[] = []
    for (const { invoiceId, document } of bodies) {
      await writeBody(tools, { companyId, party, came: { fileName: file.name, by }, receivedOn: cameOn(input.day, document), xmlFileId: xmlFile.id, candidates: candidates.get(document.currency)! }, { invoiceId, document, pdf: pdfs.get(invoiceId) ?? null, file: null })
      came.push({ id: invoiceId, number: document.number, day: document.issueDate })
    }
    return came
  })
  return result
}

/** POST /payables/invoice-files/back (payables.manage): what one press brought in is cancelled again; what somebody went on with stays. */
export async function takeBackFiles(caller: CommandCaller, input: { readonly companyId?: string | undefined; readonly invoiceIds: readonly string[]; readonly given?: readonly Given[] | undefined; readonly reason: string }, idempotencyKey: string): Promise<{ back: number; stay: string[]; /** Who keeps the tax number that came with them. */ numbersStay: string[] }> {
  // The numbers that a yes wrote on a supplier of ours go with them. That asks for the right to change that supplier, as the yes did, before anything is done.
  if (input.given?.length) {
    // Of no invoice (the number was written, and then the bill was refused): of the company that the page says.
    const companyId = input.invoiceIds[0] ? (await officeInvoice(caller, input.invoiceIds[0], PAYABLES_MANAGE)).invoice.companyId : input.companyId
    if (!companyId || !rightsAt(caller, companyId).addsSuppliers) throw new ForbiddenError()
    for (const given of input.given) await mayTakeBack(caller, given)
  }
  let back = 0
  const stay: string[] = []
  for (const id of input.invoiceIds) {
    const { invoice } = await officeInvoice(caller, id, PAYABLES_MANAGE)
    try {
      if (invoice.status !== 'VOIDED') await voidInvoice(caller, id, { version: invoice.version, reason: input.reason }, `${idempotencyKey}:${id}`)
      back++
    } catch (error) {
      if (!isDomainError(error)) throw error
      stay.push(invoice.number)
    }
  }
  const numbersStay: string[] = []
  for (const given of input.given ?? []) {
    const { back: gone, name } = await takeNumbersBack(caller, given, `${idempotencyKey}:n:${given.partyId}`)
    if (!gone) numbersStay.push(name)
  }
  return { back, stay, numbersStay }
}
