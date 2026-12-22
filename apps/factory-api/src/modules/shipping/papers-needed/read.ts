import { toUtcIso } from '@nexus/factory-domain/core/time'
import { DECLARATIONS_GENERATE } from '@nexus/factory-domain/compliance/declarations/permissions'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { SHIPPING_CUSTOMS_MANAGE } from '@nexus/factory-domain/shipping/customs/permissions'
import { destinationClassOf, isEuState, ownCustomsRules } from '@nexus/factory-domain/shipping/customs/rules'
import { askWords, papersNeeded, stopping, type NeededPaper, type PaperNeed } from '@nexus/factory-domain/shipping/papers-needed/rules'
import { SHIPPING_DDT_ISSUE, SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { mayOn, officeContextOf } from '../access'
import { declarationOf } from '../customs/declarations'
import { countryOf, leavingFrom, shipToPlace } from '../customs/facts'
import { lawHoldsFor } from '../documents/law'
import { customsDocumentsOf, seesValuesOf } from '../customs/papers'
import { readDocuments } from '../documents/read'
import { officeShipment } from '../shipments/shipments'
import type { ShipmentHeader } from '../store'
import { wayOf } from '../warehouse-leg/way'
import { partsStand } from '../warehouse-parts/store'
import type { PapersView } from './contract'

/** Which record a paper is asked on: the product for a paper of the law (Quality makes it there), else the shipment. */
export const askedOn = (paper: NeededPaper, styleId: string | null, shipmentId: string | null): { readonly type: 'Style' | 'Shipment'; readonly id: string } | null =>
  (paper === 'DECLARATION' || paper === 'LEAFLET') && styleId ? { type: 'Style', id: styleId } : shipmentId ? { type: 'Shipment', id: shipmentId } : null

/** The start of the task's title, in both languages: how an open ask is found again (no column of its own). */
export const titlesOf = (paper: NeededPaper, product: string | null): string[] => (['en', 'it'] as const).map((locale) => askWords(locale, { paper, product, box: '', customer: '' }).title)

/** The open ask of a paper, when there is one. */
export async function openAskOf(db: CommandTx, on: { readonly type: string; readonly id: string }, titles: readonly string[]) {
  return db.task.findFirst({ where: { recordType: on.type, recordId: on.id, status: 'OPEN', title: { in: [...titles] } }, select: { id: true, assigneeId: true, createdAt: true }, orderBy: { createdAt: 'desc' } })
}

/** The papers of a shipment (read inside a command too: the window "Pack…" shows one that is not made yet). */
export async function readPapers(db: CommandTx, context: OfficeContext, shipment: ShipmentHeader): Promise<PapersView> {
  const { facts, documents } = await readDocuments(db, shipment)
  // In our warehouse the next way counts: from there to the customer. A paper made for the way before is not one for this border.
  const way = await wayOf(db, shipment)
  const { from, fromSaid, other, by } = await leavingFrom(db, way.siteId)
  const to = countryOf(way.shipTo)
  // Its pieces leave our warehouse one by one: each has customs papers of its own (../warehouse-parts).
  const destination = (await partsStand(db, shipment.id)) ? null : destinationClassOf(to, from, shipToPlace(way.shipTo))
  const ofThisWay = (at: Date): boolean => way.since === null || at.getTime() >= way.since.getTime()
  const customs = destination === 'EXPORT' ? (await customsDocumentsOf(db, shipment)).filter((document) => ofThisWay(document.createdAt)) : []
  const declared = destination === 'EXPORT' ? await declarationOf(db, shipment.id) : null
  const entry = declared && ofThisWay(declared.createdAt) ? declared : null
  const postal = [...customs].filter((document) => document.kind === 'CN22' || document.kind === 'CN23').sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  const missing = (styleId: string, revision: number | null, kind: string) => documents.documents.some((document) => document.kind === kind && document.style?.id === styleId && document.style.revision === revision && document.state === 'MISSING')
  const place = { companyId: shipment.companyId }
  const needs = papersNeeded({
    status: shipment.status,
    goesOn: way.since !== null && way.leftAt === null,
    lawStops: await lawHoldsFor(db, shipment),
    note: { required: facts.ddt.required, number: facts.ddt.live?.number ?? null },
    products: facts.styles
      .filter((style) => style.documentsRequired)
      .map((style) => ({ styleId: style.styleId, code: style.code, name: style.name, revision: style.revision, declaration: !missing(style.styleId, style.revision, 'DECLARATION_OF_CONFORMITY'), leaflet: !missing(style.styleId, style.revision, 'USER_INFORMATION') })),
    customs: { destination, by, fromEu: isEuState(from), invoice: customs.some((document) => document.kind === 'COMMERCIAL_INVOICE'), postalForm: (postal?.kind as 'CN22' | 'CN23' | undefined) ?? null, entry: entry ? { mrn: entry.mrn } : null },
    may: { note: mayOn(context, SHIPPING_DDT_ISSUE, shipment), law: mayOn(context, DECLARATIONS_MANAGE, place) || mayOn(context, DECLARATIONS_GENERATE, place), customs: mayOn(context, SHIPPING_CUSTOMS_MANAGE, shipment) && seesValuesOf(context), entry: mayOn(context, SHIPPING_CUSTOMS_MANAGE, shipment) },
  })
  const papers: PapersView['papers'] = []
  for (const need of needs) papers.push({ ...need, asked: need.state === 'MISSING' ? await askedFor(db, need, shipment.id) : null })
  return { papers, stops: stopping(needs), customs: { from, fromSaid, other, site: fromSaid && other === null ? null : ((await db.site.findUnique({ where: { id: way.siteId }, select: { name: true } }))?.name ?? null), to, destination, by, ownRules: destination !== 'DOMESTIC' && ownCustomsRules(to, shipToPlace(way.shipTo)) } }
}

async function askedFor(db: CommandTx, need: PaperNeed, shipmentId: string): Promise<{ name: string | null; at: string } | null> {
  const on = askedOn(need.paper, need.product?.styleId ?? null, shipmentId)
  const open = on ? await openAskOf(db, on, titlesOf(need.paper, need.product?.name ?? null)) : null
  if (!open) return null
  const person = open.assigneeId ? await db.user.findUnique({ where: { id: open.assigneeId }, select: { displayName: true } }) : null
  return { name: person?.displayName ?? null, at: toUtcIso(open.createdAt) }
}

/** GET /shipping/shipments/:shipmentId/papers-needed */
export async function papersOf(caller: CommandCaller, shipmentId: string): Promise<PapersView> {
  const context = officeContextOf(caller)
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_VIEW)
  return caller.withClient((db) => readPapers(db, context, shipment))
}
