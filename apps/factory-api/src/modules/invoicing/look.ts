import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { wordsOfColumns } from '@nexus/factory-domain/documents/look/accounts'
import { readyOf } from '@nexus/factory-domain/documents/look/design'
import { isOwnColumn, paperOf, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { paperLanguageOf, type DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { invoiceCopyOf } from '@nexus/factory-domain/invoicing/document'
import { INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { isSelfInvoiceDocType, SELF_INVOICE_DOC_TYPES } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { serverClock } from '../../core/time'
import { designOf } from '../../platform/documents/looks/in-use'
import { basicsOf, changeableLook, companyWearing, draftForInvoice, putIntoUse, readableLook, refuseForOnePaper, refuseLook, strangeAccountsIn } from '../../platform/documents/looks/looks'
import { lookRefused } from '../../platform/documents/looks/rights'
import { renderDocumentPdf } from '../../platform/documents/pdf'
import { onDraft } from './drafts'
import { issuedInvoiceOf } from './invoice-files'
import { numberPreview, seriesKindFor } from './issue'
import { lineKeysOf, lookAtIssue, paperWordsOf } from './paper-facts'
import { mayOn, officeContextOf, officeInvoice, readLines, type InvoiceRow } from './store'
import { companyDay } from '../../core/zones'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * An invoice and the look of its paper (Invoice.documentLookId, paperWords; platform/documents/looks):
 *
 *   GET    /invoicing/papers?companyId&paper        the invoices or credit notes a look may be shown with, the newest first: drafts
 *                                                   and issued ones the person may see
 *   GET    /invoicing/invoices/:invoiceId/paper     what its paper says, as data: the designer draws the paper from it. Its amounts
 *                                                   are the price grain: a person without it gets none of it (a made-up paper then)
 *   GET    /invoicing/paper-frame?companyId&lookId  the company's facts and the look a screen draws it with
 *   GET    …/paper-preview?lookId&language          the PDF of it in a look, with the "sample" banner; stored nowhere
 *   PUT    …/paper-words                            a person's own words in the look's own columns, line by line (a draft only)
 *   POST   …/look                                   a draft of a look for this one invoice, from the one it would get
 *   PUT    …/look                                   that look is used: for this invoice only, the next one looks as before
 *   DELETE …/look                                   the invoice looks as the others again
 *
 * All of it asks what the draft itself asks (invoices.view to see, invoices.manage to change). At the issue the invoice keeps the
 * look it is made with (paper-facts.ts lookAtIssue); from then on neither changes. The e-invoice file takes nothing of any of this.
 */

const PAPER_DOC_TYPES: Readonly<Record<'INVOICE' | 'CREDIT_NOTE', Prisma.InvoiceWhereInput>> = { INVOICE: { docType: { not: 'TD04' } }, CREDIT_NOTE: { docType: 'TD04' } }

/** GET /invoicing/papers */
export async function papersToShow(caller: CommandCaller, query: { readonly companyId: string; readonly paper: 'INVOICE' | 'CREDIT_NOTE'; readonly partyId?: string | undefined; readonly q?: string | undefined }) {
  const actor = actorOf(officeContextOf(caller))
  const q = query.q?.trim()
  const rows = await caller.withClient((db) =>
    db.invoice.findMany({
      where: {
        AND: [
          scopeWhere(actor, INVOICES_VIEW, { company: 'companyId', party: 'buyerPartyId' }) as Prisma.InvoiceWhereInput,
          { companyId: query.companyId },
          PAPER_DOC_TYPES[query.paper],
          // A self-invoice holds what a supplier asked: no paper of ours to a customer.
          { docType: { notIn: [...SELF_INVOICE_DOC_TYPES] } },
          ...(query.partyId ? [{ buyerPartyId: query.partyId }] : []),
          ...(q ? [{ OR: [{ number: { contains: q, mode: 'insensitive' as const } }, { buyer: { legalName: { contains: q, mode: 'insensitive' as const } } }, { buyer: { tradeName: { contains: q, mode: 'insensitive' as const } } }] }] : []),
        ],
      },
      select: { id: true, number: true, status: true, buyerPartyId: true, buyer: { select: { legalName: true, tradeName: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 30,
    }),
  )
  return { papers: rows.map((row) => ({ id: row.id, number: row.number, draft: row.status === 'DRAFT', party: { id: row.buyerPartyId, name: row.buyer.tradeName?.trim() || row.buyer.legalName } })) }
}

/** The invoice as its paper prints it, a draft as it would be issued today; null: it names no buyer yet. */
async function paperOfInvoice(caller: CommandCaller, invoice: InvoiceRow, asked?: DocumentLanguage) {
  return caller.withClient(async (db) => {
    const today = await companyDay(db, invoice.companyId, serverClock.now())
    let draftAs: { number: string; issueDate: string } | undefined
    if (invoice.status === 'DRAFT') {
      if (!(invoice.billTo as { address?: unknown } | null)?.address) return null
      const kind = await seriesKindFor(db, invoice.companyId, invoice.docType)
      draftAs = { number: (kind ? await numberPreview(db, invoice.companyId, kind, today) : null) ?? '—', issueDate: today }
    }
    const found = (await issuedInvoiceOf(db, invoice.id, { draftAs, language: asked }))!
    const language = asked ?? paperLanguageOf(found.language)
    return { document: invoiceCopyOf(found.issued, language), language, lookId: found.lookId }
  })
}

const paperNameOf = (invoice: Pick<InvoiceRow, 'docType'>): Paper => paperOf({ type: 'INVOICE_COPY', invoice: { kind: invoice.docType } })

/** GET /invoicing/invoices/:invoiceId/paper */
export async function invoicePaper(caller: CommandCaller, invoiceId: string, query: { readonly language?: DocumentLanguage | undefined }) {
  const invoice = await officeInvoice(caller, invoiceId)
  const paper = await paperOfInvoice(caller, invoice, query.language)
  const party = await caller.withClient((db) => db.party.findUnique({ where: { id: invoice.buyerPartyId }, select: { legalName: true, tradeName: true } }))
  const lines = await caller.withClient((db) => readLines(db, invoice.id))
  const words = await caller.withClient((db) => db.invoice.findUnique({ where: { id: invoice.id }, select: { paperWords: true, documentLookId: true } }))
  // What it prints with: the look it was issued with, or for a draft the one it would be.
  const lookId = invoice.status === 'DRAFT' ? await caller.withClient((db) => lookAtIssue(db, invoice)) : (words?.documentLookId ?? null)
  const look = lookId ? await caller.withClient((db) => db.documentLook.findUnique({ where: { id: lookId }, select: { id: true, revision: true, scope: true, design: true } })) : null
  const design = look ? designOf(look.design) : null
  return {
    invoiceId: invoice.id,
    version: invoice.version,
    number: invoice.number,
    draft: invoice.status === 'DRAFT',
    party: { id: invoice.buyerPartyId, name: party?.tradeName?.trim() || (party?.legalName ?? '—') },
    paper: paperNameOf(invoice) as 'INVOICE' | 'CREDIT_NOTE',
    language: paper?.language ?? ('it' as const),
    lookId: words?.documentLookId ?? null,
    look: look && design ? { id: look.id, revision: look.revision, ready: readyOf(design), own: look.scope === 'PAPER' } : null,
    ownColumns: design ? design.papers[paperNameOf(invoice)].lines.columns.filter((column) => isOwnColumn(column.key)).map((column) => ({ key: column.key, label: column.label ?? { it: '', en: '' } })) : [],
    lineNames: lines.map((line) => [line.description, sizeShown(line.size, paper?.language ?? 'it')].filter(Boolean).join(' · ')),
    lineKeys: lineKeysOf(lines),
    paperWords: paperWordsOf(words?.paperWords),
    document: asMoney('price', paper ? (JSON.parse(JSON.stringify(paper.document)) as Record<string, unknown>) : null),
    mayChange: invoice.status === 'DRAFT' && mayOn(officeContextOf(caller), INVOICES_MANAGE, { companyId: invoice.companyId, partyId: invoice.buyerPartyId }),
  }
}

/**
 * GET /invoicing/paper-frame: what a screen draws an invoice's paper with beside its words: the company's facts and, when one is named, the
 * look (absent: the paper as it was before there were looks). For who may see invoices of the company; a customer's own look over that customer.
 */
export async function paperFrame(caller: CommandCaller, query: { readonly companyId: string; readonly lookId?: string | undefined }) {
  const context = officeContextOf(caller)
  if (!can(actorOf(context), INVOICES_VIEW, { companyId: query.companyId })) throw new NotFoundError('Company not found.')
  const look = query.lookId ? await caller.withClient((db) => db.documentLook.findUnique({ where: { id: query.lookId! }, select: { companyId: true, partyId: true, design: true } })) : null
  if (query.lookId && (!look || look.companyId !== query.companyId || (look.partyId !== null && !mayOn(context, INVOICES_VIEW, { companyId: look.companyId, partyId: look.partyId })))) throw new NotFoundError('Look not found.')
  return { basics: await basicsOf(caller, query.companyId), design: look ? designOf(look.design) : null }
}

/** GET …/paper-preview: the PDF in a look, with the "sample" banner. Its amounts are on it: only for a person who sees prices. */
export async function invoicePaperPdf(caller: CommandCaller, invoiceId: string, query: { readonly lookId: string; readonly language?: DocumentLanguage | undefined }): Promise<{ pdf: Buffer; fileName: string }> {
  const invoice = await officeInvoice(caller, invoiceId)
  if (!heldGrains(actorOf(officeContextOf(caller))).has('price')) throw new ForbiddenError()
  const look = await readableLook(caller, query.lookId)
  if (look.companyId !== invoice.companyId || (look.partyId !== null && look.partyId !== invoice.buyerPartyId)) throw new NotFoundError('Look not found.')
  const paper = await paperOfInvoice(caller, invoice, query.language)
  if (!paper) throw new InvalidStateError('The invoice names no buyer yet: its paper waits for the customer\'s tax details.', 'Sulla fattura non c’è ancora il cliente: la carta aspetta i suoi numeri fiscali.')
  const company = await companyWearing(caller, look)
  if (legalProblems(company).length > 0) throw new InvalidStateError('The company is not complete: a paper cannot be printed without its address and its tax number.', 'Mancano dei dati della società: senza il suo indirizzo e il suo numero fiscale la carta non si stampa.')
  const composed = composeDocument({ ...paper.document, company, sample: true })
  return { pdf: await renderDocumentPdf(composed), fileName: `${composed.title} - ${composed.banner}.pdf` }
}

/** PUT …/paper-words: the words of the look's own columns, by column and line; a line nobody wrote on is left out. */
export async function putPaperWords(caller: CommandCaller, invoiceId: string, body: { readonly version?: number | undefined; readonly words: Readonly<Record<string, Readonly<Record<string, string>>>> }, idempotencyKey?: string): Promise<{ version: number }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  const columns = Object.keys(body.words)
  if (columns.length > 14 || columns.some((column) => !isOwnColumn(column))) throw new ValidationError('These are no columns of a look.', [{ path: 'body/words', ...inWords('Words go into the columns a look calls its own.', 'Puoi scrivere solo nelle colonne che l’aspetto lascia a te.') }])
  // A person who writes a draft never writes another account on it: the paper pays to the company's own.
  const [strange] = await strangeAccountsIn(caller, invoice.companyId, wordsOfColumns(body.words))
  if (strange) throw new ValidationError('These words name another bank account.', [{ path: 'body/words/account', ...inWords(`These words name another bank account (${strange}). A paper names only the company's own.`, `In queste parole c’è un altro conto bancario (${strange}). Su una carta va solo il conto della società.`) }])
  return onDraft(caller, invoice, { name: 'invoices.setPaperWords', idempotencyKey, input: { invoiceId, ...body }, version: body.version }, async (tools, current) => {
    const keys = new Set(lineKeysOf(await readLines(tools.tx, current.id)))
    // Words of a line the invoice no longer has go with it.
    const words = Object.fromEntries(columns.map((column) => [column, Object.fromEntries(Object.entries(body.words[column]!).flatMap(([key, value]) => (keys.has(key) && value.trim() !== '' ? [[key, value.trim().slice(0, 200)]] : [])))]))
    const row = await tools.tx.invoice.update({ where: { id: current.id }, data: { paperWords: words as Prisma.InputJsonValue, updatedAt: tools.now }, select: { version: true } })
    tools.audit({ recordType: 'Invoice', recordId: current.id, companyId: current.companyId, after: { paperWords: columns } })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: current.docType, created: false, partyId: current.buyerPartyId } })
    return { version: row.version }
  })
}

/** POST …/look: a draft of a look for this one invoice. */
export async function draftInvoiceLook(caller: CommandCaller, invoiceId: string, idempotencyKey?: string): Promise<{ lookId: string }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  if (invoice.status !== 'DRAFT') throw new InvalidStateError(`The invoice is ${invoice.status}: its paper never changes any more.`, 'La fattura è già fatta: la sua carta non cambia più.')
  if (isSelfInvoiceDocType(invoice.docType)) throw new InvalidStateError('A self-invoice is no paper to a customer: it has no look.', 'Un’autofattura non va a un cliente: non ha un aspetto.')
  const lookId = await caller.withClient((db) => lookAtIssue(db, invoice))
  return draftForInvoice(caller, { companyId: invoice.companyId, partyId: invoice.buyerPartyId, lookId }, idempotencyKey)
}

/** PUT …/look: this look for this invoice only. */
export async function useInvoiceLook(caller: CommandCaller, invoiceId: string, body: { readonly version?: number | undefined; readonly lookId: string }, idempotencyKey?: string): Promise<{ version: number; lookId: string }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  const look = await changeableLook(caller, body.lookId)
  if (look.companyId !== invoice.companyId || (look.partyId !== null && look.partyId !== invoice.buyerPartyId)) throw new NotFoundError('Look not found.')
  if (isSelfInvoiceDocType(invoice.docType)) throw new InvalidStateError('A self-invoice is no paper to a customer: it has no look.', 'Un’autofattura non va a un cliente: non ha un aspetto.')
  if (look.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version is in use already.')
  await refuseLook(caller, look)
  await refuseForOnePaper(caller, look, invoice.buyerPartyId)
  return onDraft(caller, invoice, { name: 'invoices.useLook', idempotencyKey, input: { invoiceId, ...body }, version: body.version }, async (tools, current) => {
    const draft = await tools.tx.documentLook.findUnique({ where: { id: look.id }, select: { usedAt: true } })
    if (!draft || draft.usedAt !== null) throw lookRefused('NOT_A_DRAFT', 'This version is in use already.')
    const before = (await tools.tx.invoice.findUnique({ where: { id: current.id }, select: { documentLookId: true } }))!.documentLookId
    await putIntoUse(tools, look, { scope: 'PAPER', partyId: current.buyerPartyId, papers: [paperNameOf(current)] })
    const row = await tools.tx.invoice.update({ where: { id: current.id }, data: { documentLookId: look.id, updatedAt: tools.now }, select: { version: true } })
    tools.audit({ recordType: 'Invoice', recordId: current.id, companyId: current.companyId, before: { documentLookId: before }, after: { documentLookId: look.id } })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: current.docType, created: false, partyId: current.buyerPartyId } })
    return { version: row.version, lookId: look.id }
  })
}

/** DELETE …/look: the invoice looks as its customer's others again (`back`: as it did before, the way back of PUT). */
export async function dropInvoiceLook(caller: CommandCaller, invoiceId: string, query: { readonly version?: number | undefined; readonly back?: string | undefined }, idempotencyKey?: string): Promise<{ version: number; lookId: string | null }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  return onDraft(caller, invoice, { name: 'invoices.dropLook', idempotencyKey, input: { invoiceId, ...query }, version: query.version }, async (tools, current) => {
    const before = (await tools.tx.invoice.findUnique({ where: { id: current.id }, select: { documentLookId: true } }))!.documentLookId
    const back = query.back ? await tools.tx.documentLook.findFirst({ where: { id: query.back, companyId: current.companyId, scope: 'PAPER', partyId: current.buyerPartyId, usedAt: { not: null } }, select: { id: true } }) : null
    const row = await tools.tx.invoice.update({ where: { id: current.id }, data: { documentLookId: back?.id ?? null, updatedAt: tools.now }, select: { version: true } })
    tools.audit({ recordType: 'Invoice', recordId: current.id, companyId: current.companyId, before: { documentLookId: before }, after: { documentLookId: back?.id ?? null } })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: current.docType, created: false, partyId: current.buyerPartyId } })
    return { version: row.version, lookId: back?.id ?? null }
  })
}
