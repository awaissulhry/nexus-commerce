import { saidAlways } from '@nexus/factory-domain/core/errors'
import type { FactoryClient } from '@nexus/factory-db'
import { BRANDING_RECORD_TYPE } from '@nexus/factory-domain/branding/rules'
import { LOOK_PICTURE_RECORD } from '@nexus/factory-domain/documents/look/contracts'
import { isDocumentType, pricedDocument } from '@nexus/factory-domain/documents/model'
import type { CommandTx } from '../../core/command'

/**
 * B-OF-001 / B-OF-012 (order files tab; 13-backend §3): the papers Nexus made itself — a generated document (an order confirmation, a
 * proforma, a packing list, a commercial invoice … platform/documents, GeneratedDocument.fileId), an invoice's XML or PDF
 * (Invoice.xmlFileId / pdfFileId), a shipment's proof of delivery (Shipment.podFileId) and a return label (ReturnLabel.labelFileId).
 * A made paper is never deleted (it is replaced by a new version) and never renamed; one that shows our prices by its kind (a priced
 * DocumentType, documents/model PRICED_DOCUMENT_TYPES, or an invoice's file) is born priced and never loses the mark (B-CP-015).
 * One query per source, for the asked ids only (never one per file). Read with the caller's client: the office reads these tables.
 */

export const MADE_PAPERS = ['GENERATED', 'INVOICE', 'POD', 'RETURN_LABEL'] as const
export type MadePaper = (typeof MADE_PAPERS)[number]

export interface MadeFact {
  readonly made: MadePaper
  /** It shows our prices by its kind: its mark stays. */
  readonly bornPriced: boolean
}

/** The words of a refusal for a made paper (409). */
export const MADE_WORDS = Object.freeze({
  delete: saidAlways('A paper Nexus made is replaced by a new version, never removed.', 'Un documento fatto da Nexus si sostituisce con una versione nuova, non si toglie.'),
  rename: saidAlways('A paper Nexus made keeps its name.', 'Un documento fatto da Nexus tiene il suo nome.'),
  unmark: saidAlways('This document shows our prices by its kind: the mark stays.', 'Questo tipo di documento mostra i nostri prezzi: il segno resta.'),
  picture: saidAlways('Papers were made with this picture: it is kept.', 'Con questa immagine sono stati fatti dei documenti: resta.'),
})

type Reader = Pick<FactoryClient | CommandTx, 'generatedDocument' | 'invoice' | 'shipment' | 'returnLabel'>

/** Which of `fileIds` are papers Nexus made, and whether each was born priced. */
export async function madePapersOf(db: Reader, fileIds: readonly string[]): Promise<Map<string, MadeFact>> {
  const out = new Map<string, MadeFact>()
  const ids = [...new Set(fileIds)]
  if (ids.length === 0) return out
  for (const row of await db.generatedDocument.findMany({ where: { fileId: { in: ids } }, select: { fileId: true, kind: true } })) {
    out.set(row.fileId, { made: 'GENERATED', bornPriced: isDocumentType(row.kind) && pricedDocument(row.kind) })
  }
  for (const row of await db.invoice.findMany({ where: { OR: [{ xmlFileId: { in: ids } }, { pdfFileId: { in: ids } }] }, select: { xmlFileId: true, pdfFileId: true } })) {
    for (const fileId of [row.xmlFileId, row.pdfFileId]) if (fileId && ids.includes(fileId)) out.set(fileId, { made: 'INVOICE', bornPriced: true })
  }
  for (const row of await db.shipment.findMany({ where: { podFileId: { in: ids } }, select: { podFileId: true } })) if (row.podFileId && !out.has(row.podFileId)) out.set(row.podFileId, { made: 'POD', bornPriced: false })
  for (const row of await db.returnLabel.findMany({ where: { labelFileId: { in: ids } }, select: { labelFileId: true } })) if (row.labelFileId && !out.has(row.labelFileId)) out.set(row.labelFileId, { made: 'RETURN_LABEL', bornPriced: false })
  return out
}

/** The files that hold a picture of the papers: a company's logos, and the pictures of its looks. */
const PAPER_PICTURES: readonly string[] = [BRANDING_RECORD_TYPE, LOOK_PICTURE_RECORD]

/**
 * Whether papers were, or are, made with this picture: the company's logo now, one in a look that was put into use (it can be used
 * again), or a logo an invoice was issued with. Such a file is never removed (the database refuses it too).
 */
export async function onPapers(db: Pick<FactoryClient | CommandTx, 'companyBranding' | 'invoice' | '$queryRaw'>, file: { readonly id: string; readonly recordType: string; readonly companyId: string | null }): Promise<boolean> {
  if (!PAPER_PICTURES.includes(file.recordType) || !file.companyId) return false
  if (await db.companyBranding.findFirst({ where: { companyId: file.companyId, OR: [{ logoFileId: file.id }, { logoDarkFileId: file.id }] }, select: { id: true } })) return true
  const looks = await db.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM "DocumentLook" WHERE "companyId" = ${file.companyId}::uuid AND "usedAt" IS NOT NULL AND strpos("design"::text, ${file.id}) > 0 LIMIT 1`
  if (looks.length > 0) return true
  return (await db.invoice.findFirst({ where: { companyId: file.companyId, OR: [{ paperKept: { path: ['logoFileId'], equals: file.id } }, { paperKept: { path: ['logoDarkFileId'], equals: file.id } }] }, select: { id: true } })) !== null
}
