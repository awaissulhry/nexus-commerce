import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { returnSeqIn } from '@nexus/factory-domain/sales/returns/find'
import { SALES_RETURNS_RECEIVE } from '@nexus/factory-domain/sales/returns/permissions'
import { RECEIVING_STATUSES } from '@nexus/factory-domain/sales/returns/rules'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { scanCodeWhere } from '../returns-depth/scan'

/** The returns whose goods this person may take in now: open, inside their grants (the wall between customers), a floor device at its own site. */
export const openAtDock = (context: OfficeContext | FloorContext): Prisma.ReturnAuthorisationWhereInput => ({
  AND: [
    scopeWhere(actorOf(context), SALES_RETURNS_RECEIVE, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ReturnAuthorisationWhereInput,
    { status: { in: [...RECEIVING_STATUSES] } },
    context.audience === 'floor' ? { siteId: context.siteId } : {},
  ],
})

/** What names a return: its number, the code on its papers, "Return #4" as its parcel says, or the customer's own reference. */
export function namedBy(text: string): Prisma.ReturnAuthorisationWhereInput {
  const said = text.trim()
  const seq = returnSeqIn(said)
  return { OR: [{ number: { equals: said, mode: 'insensitive' } }, { customerRef: { equals: said, mode: 'insensitive' } }, ...scanCodeWhere(said), ...(seq === null ? [] : [{ customerSeq: seq }])] }
}
