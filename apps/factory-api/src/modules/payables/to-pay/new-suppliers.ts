import type { Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, reachesEveryParty, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { checkAddress } from '@nexus/factory-domain/parties/addresses'
import { suggestPartyCode } from '@nexus/factory-domain/parties/new-customer'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { newParty } from '@nexus/factory-domain/parties/rules'
import { checkTaxIdentity, suggestTaxMode, taxKeysOf } from '@nexus/factory-domain/parties/tax'
import { FatturaPaReadError, readFatturaPa, type ReceivedDocument, type ReceivedFatturaPa, type ReceivedParty } from '@nexus/factory-domain/payables/fatturapa'
import { PAYABLES_MANAGE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { whoMay } from '../../../platform/auth/roles/who'
import { ApiError } from '../../../core/errors'
import { readStoredFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { insertParty, lockParty, lockTaxNumbers, tenantOf } from '../../parties/store'
import { recordDelivery } from '../sdi'
import { asSystem, officeOf, type Reader } from '../store'
import { giveNumbers, maybeOurs, notYours, type Given, type MaybeOurs } from './is-it-yours'
import { companyDay } from '../../../core/zones'

/**
 * The first invoice of a supplier nobody typed in yet (the SDI inbox's SUPPLIER_UNKNOWN). It is a bill like the others, so it stands in "We must
 * pay": who sends it, its number and its amount, read from the file the tax office handed over. One press adds the sender as a supplier (their
 * name, tax numbers and address as the file says them) and brings the invoice in at once; who is there already as a customer becomes a supplier
 * too, never a second record. The inbox mixes suppliers, so it is read by who reaches every one of them at the company.
 */

const MOST = 20
const MAX_XML_BYTES = 10 * 1024 * 1024
const COLUMNS = { id: true, companyId: true, providerRef: true, sdiIdentifier: true, fileName: true, receivedAt: true, xmlFileId: true, status: true, problem: true, version: true } as const satisfies Prisma.SdiInboxItemSelect
type Item = Prisma.SdiInboxItemGetPayload<{ select: typeof COLUMNS }>

/** The kept file, read; null: none was kept, the store does not answer, or it is no readable invoice. */
async function fileOf(system: CommandCaller, item: Item): Promise<{ xml: string; read: ReceivedFatturaPa } | null> {
  if (!item.xmlFileId) return null
  const file = await system.withClient((client) => client.storedFile.findUnique({ where: { id: item.xmlFileId! }, select: { storeAccountId: true, storageKey: true } }))
  if (!file) return null
  try {
    const xml = (await readStoredFile(processFiles(), system, file, MAX_XML_BYTES)).toString('utf8')
    return { xml, read: readFatturaPa(xml) }
  } catch (error) {
    if (error instanceof FatturaPaReadError || error instanceof ApiError || error instanceof NotFoundError) return null
    throw error
  }
}

/** Who has these tax numbers already, though not as a supplier. */
async function knownAs(db: Reader, companyId: string, sender: ReceivedParty): Promise<{ id: string; name: string; roles: string[]; version: number; status: string } | null> {
  const keys = taxKeysOf({ vatNumber: sender.vatNumber, fiscalCode: sender.fiscalCode })
  if (keys.vatNumbers.length + keys.fiscalCodes.length === 0) return null
  const rows = await db.partyTaxIdentity.findMany({
    where: { OR: [{ vatNumber: { in: [...keys.vatNumbers] } }, { fiscalCode: { in: [...keys.fiscalCodes] } }], party: { OR: [{ companyId: null }, { companyId }] } },
    select: { party: { select: { id: true, legalName: true, roles: true, version: true, status: true } } },
    orderBy: { partyId: 'asc' },
    take: 1,
  })
  const party = rows[0]?.party
  return party ? { id: party.id, name: party.legalName, roles: [...party.roles], version: party.version, status: party.status } : null
}

/** GET /payables/new-suppliers?companyId (payables.view): the waiting invoices whose sender is no supplier of ours yet, oldest first. */
export async function newSuppliers(caller: CommandCaller, query: { readonly companyId: string }) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const at = { companyId: query.companyId }
  if (!can(actor, PAYABLES_VIEW, at)) throw new NotFoundError('Company not found.')
  // Who reaches some suppliers only is told nothing of the others, and nothing is missing on their page.
  if (!reachesEveryParty(actor, PAYABLES_VIEW, at)) return { rows: [], may: false, who: [] }
  const system = asSystem(caller)
  const items = await caller.withClient((db) => db.sdiInboxItem.findMany({ where: { companyId: query.companyId, status: 'OPEN', problem: 'SUPPLIER_UNKNOWN' }, select: COLUMNS, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], take: MOST }))
  const may = can(actor, PAYABLES_MANAGE, at) && can(actor, PARTIES_MANAGE, at)
  const rows = []
  for (const item of items) {
    const file = await fileOf(system, item)
    const sender = file?.read.supplier ?? null
    const known = sender ? await caller.withClient((db) => knownAs(db, query.companyId, sender)) : null
    rows.push({
      itemId: item.id,
      version: item.version,
      receivedOn: businessDate(item.receivedAt), // an Italian e-invoice: the day it came in Italy
      fileName: item.fileName,
      sender: sender ? { name: sender.name, taxNumber: sender.vatNumber ?? sender.fiscalCode } : null,
      /** A customer (or somebody else) of ours already: they become a supplier too. */
      known: known ? { id: known.id, name: known.name } : null,
      /** A supplier of ours without a tax number who may be the sender: the page asks. */
      maybe: sender && !known ? await caller.withClient((db) => maybeOurs(db, actor, query.companyId, sender, file!.read.documents)) : null,
      invoices: (file?.read.documents ?? []).map((document) => ({ number: document.number, day: document.issueDate, kind: document.kind, amount: asMoney('cost', document.grossTotal), currency: document.currency, dueDate: document.dueDate })),
    })
  }
  const who = may || rows.length === 0 ? [] : ((await caller.withClient((db) => whoMay(db, [PARTIES_MANAGE], query.companyId, serverClock.now(), PAYABLES_MANAGE))).get(PARTIES_MANAGE) ?? []).map((person) => person.name)
  return { rows, may, who }
}

/** Who the sender of a file is to us, when no supplier of ours has their numbers; and why they cannot become one now, by its code. Read by ../from-file too. */
export async function senderKnown(db: Reader, actor: Actor, companyId: string, sender: ReceivedParty, documents: readonly ReceivedDocument[], today: string): Promise<{ readonly known: Awaited<ReturnType<typeof knownAs>>; readonly maybe: MaybeOurs | null; readonly problem: string | null }> {
  const known = await knownAs(db, companyId, sender)
  if (known) return { known, maybe: null, problem: known.status === 'BLOCKED' || known.status === 'ARCHIVED' ? 'KNOWN_CLOSED' : null }
  const problem = !sender.name ? 'NO_NAME' : identityOf(sender, today).ok ? null : 'TAX_NUMBERS'
  return { known: null, maybe: problem ? null : await maybeOurs(db, actor, companyId, sender, documents), problem }
}

const identityOf = (sender: ReceivedParty, today: string) => {
  const country = sender.country ?? 'IT'
  return checkTaxIdentity({ country, taxMode: suggestTaxMode({ country, hasVatNumber: sender.vatNumber !== null }), vatNumber: sender.vatNumber, fiscalCode: sender.fiscalCode, validFrom: today })
}

/** The sender becomes a supplier, inside the caller's command: a new record as the file says them, or the one they have already. */
export async function senderAsSupplier(tools: CommandTools, input: { readonly companyId: string; readonly sender: ReceivedParty; readonly currency: string; readonly today: string; /** What brought them, for the history. */ readonly from: string; readonly documents: readonly ReceivedDocument[]; /** What the person answered to "Is it yours?": who it is, or null: somebody else. Left out: nobody was asked. */ readonly ours?: string | null | undefined }): Promise<{ id: string; name: string; created: boolean; /** What a yes wrote on them. */ given: Given | null }> {
  const { tx } = tools
  const { companyId, sender, currency, today } = input
  if (!sender.name) throw refused('NO_NAME', 'The invoice does not name who sent it.', 'Nella fattura non c’è il nome di chi l’ha mandata.')
  const tax = identityOf(sender, today)
  if (!tax.ok) throw refused('TAX_NUMBERS', 'The tax numbers in the file are not right: add the supplier by hand.', 'I numeri fiscali nel file non sono giusti: aggiungi il fornitore a mano.')
  const country = sender.country ?? 'IT'
  const address = sender.address ? checkAddress({ kinds: ['BILL_TO'], ...sender.address }) : null
  // Held first: two people who say yes to the same one write the numbers once; and of two who bring the same new one, the second finds them here.
  if (input.ours) await lockParty(tx, input.ours)
  await lockTaxNumbers(tx, tenantOf(tools.context), tax.identity)
  const known = await knownAs(tx, companyId, sender)
  if (known) {
    if (known.status === 'BLOCKED' || known.status === 'ARCHIVED') throw refused('KNOWN_CLOSED', `${known.name} is ${known.status.toLowerCase()} in our records: open them first.`, `${known.name} è bloccato o chiuso da noi: prima riapri la sua scheda.`)
    if (!known.roles.some((role) => role === 'SUPPLIER' || role === 'SUBCONTRACTOR')) {
      await tx.party.update({ where: { id: known.id }, data: { roles: [...known.roles, 'SUPPLIER'] as never, supplierStatus: 'APPROVED', supplierStatusChangedAt: tools.now, supplierStatusChangedById: null, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'parties.update', recordType: 'Party', recordId: known.id, companyId, before: { roles: known.roles }, after: { roles: [...known.roles, 'SUPPLIER'], from: input.from } })
      tools.emit({ type: 'party.updated', subject: known.id, companyId: null, payload: { partyId: known.id, code: (await tx.party.findUniqueOrThrow({ where: { id: known.id }, select: { code: true } })).code, fields: ['roles'] } })
    } else {
      // Somebody else made them in this very moment: they are here, and the history says who came second.
      tools.audit({ action: 'payables.senderHere', recordType: 'Party', recordId: known.id, companyId, after: { from: input.from, changed: false } })
    }
    return { id: known.id, name: known.name, created: false, given: null }
  }
  const maybe = await maybeOurs(tx, actorOf(tools.context), companyId, sender, input.documents)
  // The yes is somebody else's, and nobody said no: it waits for them, and no second one is made.
  if (maybe && !maybe.may && input.ours === undefined) throw notYours(maybe.name)
  if ((maybe && input.ours !== null && input.ours !== maybe.id) || (!maybe && input.ours)) throw refused('MAYBE_OURS', `${maybe?.name ?? sender.name} may be a supplier of yours already: look again, and say whether it is them.`, `${maybe?.name ?? sender.name} è forse già un nostro fornitore: guarda di nuovo, e di’ se è lui.`)
  if (maybe && input.ours) {
    const given = await giveNumbers(tools, maybe, tax.identity, address?.ok ? address.address : null)
    return { id: maybe.id, name: maybe.name, created: false, given }
  }
  const party = newParty({ code: await freeCode(tx, suggestPartyCode(sender.name)), kind: 'ORGANISATION', legalName: sender.name, roles: ['SUPPLIER'], country, currency, language: country === 'IT' ? 'it' : 'en' })
  if (!party.ok) throw refused('PARTY', party.issues[0]!.message)
  const id = await insertParty(
    tools,
    { companyId, status: 'ACTIVE', fields: party.party, identity: tax.identity, addresses: address?.ok ? [{ ...address.address, isDefaultBillTo: true, isDefaultShipTo: false }] : [], contacts: [] },
  )
  return { id, name: party.party.legalName, created: true, given: null }
}

const freeCode = async (tx: CommandTx, wanted: string): Promise<string> => {
  const base = wanted.slice(0, 20) || 'SUPPLIER'
  for (let turn = 1; turn < 100; turn++) {
    const code = turn === 1 ? base : `${base}-${turn}`
    if (!(await tx.party.findFirst({ where: { code }, select: { id: true } }))) return code
  }
  return `${base.slice(0, 15)}-${newId().slice(-8).toUpperCase()}`
}

/**
 * POST /payables/new-suppliers/:itemId/add (payables.manage and parties.manage over the company): the sender becomes a supplier and the
 * invoice comes in. Another reason that still keeps it waiting (a closed month, the same number typed in before) is answered by its code; the
 * supplier stays, and the next pickup tries again.
 */
export async function addNewSupplier(caller: CommandCaller, itemId: string, body: { readonly version: number; readonly ours?: string | null | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const item = isUuid(itemId) ? await caller.withClient((db) => db.sdiInboxItem.findUnique({ where: { id: itemId }, select: COLUMNS })) : null
  if (!item || !can(actor, PAYABLES_VIEW, { companyId: item.companyId })) throw new NotFoundError('This invoice does not wait here any more.')
  const at = { companyId: item.companyId }
  if (!reachesEveryParty(actor, PAYABLES_VIEW, at) || !can(actor, PAYABLES_MANAGE, at) || !can(actor, PARTIES_MANAGE, at)) throw new ForbiddenError()
  const system = asSystem(caller)
  const file = await fileOf(system, item)
  if (!file) throw refused('NO_FILE', 'The file of this invoice cannot be read here: add the supplier by hand, then pick the invoices up again.', 'Il file di questa fattura qui non si legge: aggiungi il fornitore a mano, poi prendi di nuovo quelle nuove.')
  const sender = file.read.supplier
  if (!sender.name) throw refused('NO_NAME', 'The invoice does not name who sent it.', 'Nella fattura non c’è il nome di chi l’ha mandata.')
  const today = await caller.withClient((db) => companyDay(db, item.companyId, serverClock.now()))
  if (!identityOf(sender, today).ok) throw refused('TAX_NUMBERS', 'The tax numbers in the file are not right: add the supplier by hand.', 'I numeri fiscali nel file non sono giusti: aggiungi il fornitore a mano.')
  const currency = file.read.documents[0]?.currency ?? 'EUR'

  const { result: supplier } = await command(caller, { name: 'payables.addNewSupplier', idempotencyKey, input: { itemId, ...body } }, async (tools) => {
    const { tx } = tools
    await tx.$queryRaw`SELECT id FROM "SdiInboxItem" WHERE id = ${item.id}::uuid FOR UPDATE`
    const now = await tx.sdiInboxItem.findUnique({ where: { id: item.id }, select: { status: true, version: true } })
    if (now?.status !== 'OPEN') throw refused('NOT_WAITING', 'This invoice does not wait any more.', 'Questa fattura non aspetta più.')
    if (now.version !== body.version) throw new DomainError('conflict', 'It changed meanwhile: look again.', [{ path: 'body/version', ...inWords('It changed meanwhile.', 'È cambiato proprio ora.') }], { en: 'It changed meanwhile: look again.', it: 'È cambiata proprio ora: guarda di nuovo.' })
    const supplier = await senderAsSupplier(tools, { companyId: item.companyId, sender, currency, today, from: item.sdiIdentifier, documents: file.read.documents, ours: body.ours })
    if (supplier.created || body.ours) tools.audit({ recordType: 'SdiInboxItem', recordId: item.id, companyId: item.companyId, after: { supplier: supplier.id, name: sender.name } })
    return supplier
  })

  // The invoice itself, as the pickup records it: by the system, so whoever added the supplier may still say yes to it.
  const outcome = await recordDelivery(system, item.companyId, { providerRef: item.providerRef, sdiIdentifier: item.sdiIdentifier, fileName: item.fileName, receivedAt: item.receivedAt.toISOString(), xml: file.xml })
  return Array.isArray(outcome) ? { supplier, invoices: outcome.map((row) => ({ id: row.invoiceId, number: row.number })), waits: null } : { supplier, invoices: [], waits: outcome.code }
}

const refused = (code: string, message: string, it?: string) => (code === 'NOT_WAITING' ? new ConflictError(message) : new DomainError('conflict', message, [{ path: `refusal/${code}`, message }], it === undefined ? undefined : { en: message, it }))
