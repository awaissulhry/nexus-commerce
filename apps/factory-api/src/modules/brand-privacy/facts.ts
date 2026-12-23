import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { designerSees, SEES_ALL, type DesignerSees, type DesignerShareFact, type RecordRef } from '@nexus/factory-domain/brand-privacy/rules'
import { PORTAL_PRIVATE_DETAILS_VIEW } from '@nexus/factory-domain/brand-privacy/permissions'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { OfficeContext } from '../../core/context'
import { seesOnlyWhileOn } from '../sales/orders/on-the-order'
import { personHidden } from './mask'

/**
 * N22 (owner round 2026-12-17, session 6): what THIS reader sees of a brand's private things, for every read that holds one — the ONE
 * place that reads the brand's shares (DesignerShare) and asks the rule (factory-domain brand-privacy/rules.ts).
 *
 *   portalSees   a portal person of the brand: all, or (no `portal.privateDetails.view`: the Designer) what the Admin shares
 *   officeSees   a factory person: all, or (reads the order only while on it: the Factory designer) what the same shares open
 *
 * The client is the caller's own: the partner scope (row-level security by party) or the tenant's. Someone who sees all costs no read.
 * `record`: the order, the order request, or both (the pair is read here); none: the brand as a whole, an "always" share only.
 */

type Client = FactoryClient | Prisma.TransactionClient

export interface PrivacyRecord {
  readonly salesOrderId?: string | null | undefined
  readonly requestId?: string | null | undefined
}

/** The records that stand for one order: the order and the Draft or Sent order it came from (either id may be given). */
export async function recordRefsOf(client: Client, record: PrivacyRecord): Promise<RecordRef[]> {
  const refs = new Map<string, RecordRef>()
  const add = (recordType: RecordRef['recordType'], recordId: string) => refs.set(`${recordType}|${recordId}`, { recordType, recordId })
  if (record.salesOrderId) {
    add('SalesOrder', record.salesOrderId)
    for (const row of await client.portalOrderRequest.findMany({ where: { salesOrderId: record.salesOrderId }, select: { id: true } })) add('PortalOrderRequest', row.id)
  }
  if (record.requestId) {
    add('PortalOrderRequest', record.requestId)
    const one = await client.portalOrderRequest.findUnique({ where: { id: record.requestId }, select: { salesOrderId: true } })
    if (one?.salesOrderId) add('SalesOrder', one.salesOrderId)
  }
  return [...refs.values()]
}

const SHARE_FACT = { what: true, recordType: true, recordId: true, endedAt: true } as const satisfies Prisma.DesignerShareSelect

/** The brand's open shares (a handful of rows). */
export const openSharesOf = (client: Client, partyId: string): Promise<DesignerShareFact[]> => client.designerShare.findMany({ where: { partyId, endedAt: null }, select: SHARE_FACT })

async function sharedWith(client: Client, partyId: string, record: PrivacyRecord | undefined): Promise<DesignerSees> {
  const shares = await openSharesOf(client, partyId)
  const onOne = shares.some((share) => share.recordId !== null)
  return designerSees({ isDesigner: true, shares, records: record && onOne ? await recordRefsOf(client, record) : [] })
}

/** What the brand's designers see of the brand as a whole: its "always" shares only. */
export const designersSeeAlways = (client: Client, partyId: string): Promise<DesignerSees> => sharedWith(client, partyId, undefined)

/** The portal person sees private details without a share (every customer role but the Designer). */
export const portalSeesPrivate = (actor: Actor, scope: { readonly companyId: string; readonly partyId: string }): boolean => can(actor, PORTAL_PRIVATE_DETAILS_VIEW, scope)

/** What a portal person sees of its brand's order (or of the brand as a whole). */
export async function portalSees(client: Client, reader: { readonly actor: Actor; readonly companyId: string; readonly partyId: string }, record?: PrivacyRecord): Promise<DesignerSees> {
  return portalSeesPrivate(reader.actor, reader) ? SEES_ALL : sharedWith(client, reader.partyId, record)
}

/** What a factory person sees of a customer's order (or of the customer as a whole). */
export async function officeSees(client: Client, context: OfficeContext, scope: { readonly companyId: string; readonly partyId: string }, record?: PrivacyRecord): Promise<DesignerSees> {
  // The designer's wall: a share opens an address to the factory's designer, never a person of the customer.
  return seesOnlyWhileOn(context, scope) ? { ...(await sharedWith(client, scope.partyId, record)), people: false } : SEES_ALL
}

/**
 * The name that stands for every person of the customer on this record (the order, or the sent order), for a designer who may not write to the
 * customer here (./mask.ts personHidden). Null: a person is read by their own name.
 */
export async function nameInstead(client: Client, actor: Actor, at: { readonly companyId: string; readonly partyId: string }, recordId: string): Promise<string | null> {
  if (!personHidden(actor, at, recordId)) return null
  const party = await client.party.findUnique({ where: { id: at.partyId }, select: { legalName: true, tradeName: true } })
  return party?.tradeName ?? party?.legalName ?? ''
}
