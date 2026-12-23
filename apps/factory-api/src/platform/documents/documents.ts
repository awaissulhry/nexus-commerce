import { z } from 'zod'
import type { FactoryClient } from '@nexus/factory-db'
import { DOCUMENTS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, type Clock } from '@nexus/factory-domain/core/time'
import { composeDocument, type ComposedDocument } from '@nexus/factory-domain/documents/compose'
import { attachClock, attachDocumentLogo, clockOf, type CompanyLegal, type DocumentInput, type DocumentLanguage, type DocumentType } from '@nexus/factory-domain/documents/model'
import { pricedDocument } from '@nexus/factory-domain/documents/model' // B-CP-015
import { sampleDocument } from '@nexus/factory-domain/documents/sample'
import type { CommandCaller, CommandTx } from '../../core/command'
import { documentLogoIn, logoIn } from '../branding/logo'
// B-W2b-422 (PLT-231): the company's document templates in use, read with its legal data.
import { attachLayoutTemplates } from '@nexus/factory-domain/documents/layouts'
import { attachLooks } from '@nexus/factory-domain/documents/look/attached'
import { looksIn, type Dress } from './looks/in-use'
import { documentTemplatesIn } from '../templates/active'
import { actorOf } from '../../core/context'
import { ApiError } from '../../core/errors'
import type { FileView } from '../files/contract'
import { storeGeneratedFile } from '../files/files'
import type { FileAudience } from '../files/rules'
import type { FilesRuntime } from '../files/service'
import { systemContext } from '../outbox/system'
import { renderDocumentPdf } from './pdf'

/**
 * Company documents as PDF (plan A1 §3.9; GAP-008): the issuing modules' way to print a quote, a purchase order, a DDT
 * or an invoice copy, and the letterhead preview.
 *
 *   storeDocumentPdf   the module's frozen document + the company's legal data, READ FROM ITS COMPANY ROW (never from a
 *                      request) → composeDocument (factory-domain: refuses an incomplete document) → the A4 PDF →
 *                      stored as a StoredFile of the record: DOCUMENT (quote, PO), or FISCAL_ARCHIVE kept ten years for
 *                      the DDT and the invoice copy (files' retention), in one command `documents.render`
 *   samplePdf          the same layouts with a made-up party and lines and a "sample" banner, never stored
 *
 * The issuing module calls storeDocumentPdf from its own flow, after its own permission check (quotes.send, ddt.issue,
 * invoices.issue), with an office caller or its job's system caller; documents.view only guards the preview.
 */

/** Documents kept in the fiscal archive (PLAN §2.8: DDTs and invoice copies; c.c. art. 2220). */
const FISCAL_TYPES: readonly DocumentType[] = ['DDT', 'INVOICE_COPY']

const addressSchema = z.object({
  line1: z.string(),
  line2: z.string().nullish(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string().nullish(),
  country: z.string(),
})

/** What a paper wears: the company's logo, its look, and (B-W2b-422) its templates in use, which print while no look does. */
const outfitIn = async (client: FactoryClient, caller: CommandCaller, companyId: string, dress: Dress | undefined) => ({
  logo: dress && 'lookId' in dress && dress.asIssued?.branding ? await logoIn(client, caller, companyId, dress.asIssued.branding.logoFileId) : await documentLogoIn(client, caller, companyId),
  templates: await documentTemplatesIn(client, caller, companyId),
  looks: dress ? await looksIn(client, caller, companyId, dress) : {},
})

/**
 * A paper printed at the packing bench looks as the office's does: the floor may not read what a paper wears (it has no right on
 * these tables), so it is read in the tenant's system scope, and only the finished PDF reaches the bench. Null: not read, the
 * paper prints without it.
 */
async function floorOutfit(caller: CommandCaller, companyId: string, dress: Dress): Promise<Awaited<ReturnType<typeof outfitIn>> | null> {
  const context = caller.factoryContext
  if (context?.audience !== 'floor') return null
  const system = Object.create(caller) as { factoryContext: CommandCaller['factoryContext'] } & CommandCaller
  system.factoryContext = systemContext(context.tenantId, context.requestId)
  try {
    return await system.withClient((client) => outfitIn(client, system, companyId, dress))
  } catch {
    return null
  }
}

/**
 * The company's legal data for its documents (c.c. art. 2250: registered office, register office and number, paid-up
 * capital, single shareholder (c. 4), liquidation (c. 3)), read from its Company row in the caller's scope (row-level
 * security keeps it to the tenant). `dress`: for one of the nine papers, the look it prints with (its customer's now, or the one
 * an invoice was issued with); left out for a letter, a mail or a page, which have none.
 */
export async function companyLegalOf(caller: CommandCaller, companyId: string, dress?: Dress): Promise<CompanyLegal> {
  if (!isUuid(companyId)) throw new NotFoundError('Company not found.')
  // B-W2b-161: and the logo of its branding (read only by an office or a system caller; the bytes when the PDF is painted).
  const { today, logo, templates, looks } = await caller.withClient(async (client) => ({ ...(await outfitIn(client, caller, companyId, dress)), today: await companyLegalIn(client, companyId) }))
  if (!today) throw new NotFoundError('Company not found.')
  // Its own data: the caller's WeakMaps hang on this object alone.
  const legal: CompanyLegal = dress && 'lookId' in dress && dress.asIssued ? attachClock({ ...dress.asIssued.company(today) }, clockOf(today)) : today
  const outfit = (dress ? await floorOutfit(caller, companyId, dress) : null) ?? { logo, templates, looks }
  return attachLooks(attachLayoutTemplates(attachDocumentLogo(legal, outfit.logo), outfit.templates), outfit.looks)
}

/** A company's legal data as its row says it now, plain: without the logo, the templates and the looks its papers wear; null: no such company. */
export async function companyLegalIn(client: Pick<FactoryClient | CommandTx, 'company'>, companyId: string): Promise<CompanyLegal | null> {
  const row = await client.company.findUnique({
    where: { id: companyId },
    select: {
      legalName: true,
      tradeName: true,
      address: true,
      country: true,
      vatNumber: true,
      fiscalCode: true,
      reaOffice: true,
      reaNumber: true,
      shareCapital: true,
      soleShareholder: true,
      inLiquidation: true,
      currency: true,
      pec: true,
      documentFooter: true,
      timezone: true,
    },
  })
  if (!row) return null
  const address = addressSchema.safeParse(row.address)
  const legal: CompanyLegal = {
    legalName: row.legalName,
    tradeName: row.tradeName,
    address: address.success ? address.data : null,
    country: row.country,
    vatNumber: row.vatNumber,
    fiscalCode: row.fiscalCode,
    reaOffice: row.reaOffice,
    reaNumber: row.reaNumber,
    shareCapital: row.shareCapital === null ? null : row.shareCapital.toFixed(2),
    soleShareholder: row.soleShareholder,
    inLiquidation: row.inLiquidation,
    currency: row.currency,
    pec: row.pec,
    documentFooter: row.documentFooter,
  }
  return attachClock(legal, row.timezone)
}

/** What an issuing module asks to print: its frozen document without the company, which comes from the Company row. */
export interface DocumentRequest {
  readonly companyId: string
  /** The record the PDF belongs to (`Quote`, `Ddt`, `Invoice`) and its id. */
  readonly recordType: string
  readonly recordId: string
  readonly document: Omit<DocumentInput, 'company' | 'sample'>
  /** Default office only; a DDT for the floor of a site, a quote for a customer's link… (the files module's rules). */
  readonly visibility?: readonly FileAudience[]
  readonly floorSiteId?: string | null
  readonly partyId?: string | null
  /** The customer whose look it prints with, and when it was issued (printed later, it looks as it did then); absent: everybody's, now. */
  readonly lookOf?: { readonly partyId: string | null; readonly at?: Date }
  readonly idempotencyKey?: string
}

export interface StoredDocument {
  readonly file: FileView
  readonly layout: string
}

/** The file name of a document: its title and number ("Documento di trasporto (DDT) 2026-000143.pdf"). */
export const documentFileName = (composed: ComposedDocument): string => `${composed.meta.title.replace(/[\\/]/g, '-')}.pdf`

/** Renders a module's document with the company's legal data and stores the PDF for its record (see the file's comment). */
export async function storeDocumentPdf(runtime: FilesRuntime, caller: CommandCaller, request: DocumentRequest): Promise<StoredDocument> {
  const company = await companyLegalOf(caller, request.companyId, request.lookOf ?? { partyId: request.partyId ?? null })
  const composed = composeDocument({ ...request.document, company, sample: false })
  const pdf = await renderDocumentPdf(composed)
  const file = await storeGeneratedFile(
    runtime,
    caller,
    {
      companyId: request.companyId,
      recordType: request.recordType,
      recordId: request.recordId,
      kind: FISCAL_TYPES.includes(composed.type) ? 'FISCAL_ARCHIVE' : 'DOCUMENT',
      originalName: documentFileName(composed),
      contentType: 'application/pdf',
      body: pdf,
      visibility: request.visibility,
      floorSiteId: request.floorSiteId,
      partyId: request.partyId,
      priced: pricedDocument(composed.type), // B-CP-015: born priced by its type
    },
    {
      commandName: 'documents.render',
      idempotencyKey: request.idempotencyKey,
      details: { documentType: composed.type, number: request.document.number, layout: composed.layout, language: composed.language },
    },
  )
  return { file, layout: composed.layout }
}

/** The letterhead preview: a sample of a layout with the company's real legal data (documents.view on its company). */
export async function samplePdf(caller: CommandCaller, input: { companyId: string; type: DocumentType; language: DocumentLanguage }, clock: Clock): Promise<{ pdf: Buffer; fileName: string }> {
  const context = caller.factoryContext
  if (!context) throw new ApiError('unauthenticated')
  if (!can(actorOf(context), DOCUMENTS_VIEW, { companyId: input.companyId })) throw new ForbiddenError()
  const company = await companyLegalOf(caller, input.companyId, { partyId: null })
  const composed = composeDocument(sampleDocument(input.type, input.language, company, businessDate(clock.now())))
  return { pdf: await renderDocumentPdf(composed), fileName: `${composed.title} - ${composed.banner}.pdf` }
}
