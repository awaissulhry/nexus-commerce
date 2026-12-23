import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { returnTurnWords } from '@nexus/factory-domain/insights/words'
import { SHIPPING_DDT_ISSUE } from '@nexus/factory-domain/shipping/permissions'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { SALES_REPAIRS_MANAGE } from '@nexus/factory-domain/sales/repairs/permissions'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { SALES_RETURNS_DECIDE } from '@nexus/factory-domain/sales/returns/permissions'
import type { CloseWarningCode } from '@nexus/factory-domain/sales/returns/rules'
import { returnWall } from '../../sales/returns/bar'
import { closeWarningsFor, lineKeyOf, liveRepairsByLine, soldFactsOf } from '../../sales/returns/store'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * Whose turn is it with a return whose goods are here: one row for each act that waits, for whoever may do that act — decide what was looked at,
 * order the replacement, make the repair, write the transport document of what goes back as it came. What waits is what the return's own page says
 * (its closeWarnings), so a row is gone with the act. What nobody looked at yet is RETURN_TO_INSPECT.
 */
type Turn = Parameters<typeof returnTurnWords>[0]

/** The most returns with goods here one read looks at. */
const MAX_RETURNS = 1000
/** The rights each act takes, ALL of them: a row stands only with who can finish it, and what was decided is carried on by who decides. */
const RIGHTS: Readonly<Record<Turn, readonly Permission[]>> = { DECIDE: [SALES_RETURNS_DECIDE], REPLACE: [SALES_RETURNS_DECIDE, ORDERS_MANAGE], REPAIR: [SALES_RETURNS_DECIDE, SALES_REPAIRS_MANAGE], NOTE: [SHIPPING_DDT_ISSUE] }
const TURN_OF: Readonly<Record<CloseWarningCode, Turn>> = { REPLACE_WITHOUT_ORDER: 'REPLACE', REPAIR_WITHOUT_ORDER: 'REPAIR', BACK_WITHOUT_DDT: 'NOTE' }

export const returnTurns: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const found = await db.returnAuthorisation.findMany({
      where: {
        AND: [
          returnWall(viewer.actor),
          {
            status: { in: ['RECEIVED', 'INSPECTED'] },
            lines: {
              some: {
                removedAt: null,
                receivedQuantity: { gt: 0 },
                OR: [{ grade: { not: null }, disposition: null }, { disposition: { in: ['REPLACE', 'SIZE_EXCHANGE'] }, replacementLineId: null }, { disposition: { in: ['REPAIR', 'RETURN_UNCHANGED'] } }, { goodsOutcome: 'BACK_TO_CUSTOMER' }],
              },
            },
          },
        ],
      },
      // The newest first: one that is done and never closed stays among them, and must not push out one that waits.
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: MAX_RETURNS,
      select: {
        id: true, number: true, customerSeq: true, companyId: true, siteId: true, partyId: true, replacementOrderId: true,
        party: { select: { tradeName: true, legalName: true } },
        lines: { where: { removedAt: null, receivedQuantity: { gt: 0 } }, select: { id: true, seq: true, size: true, kind: true, salesOrderLineId: true, invoiceLineId: true, receivedQuantity: true, grade: true, disposition: true, goodsOutcome: true, replacementLineId: true, updatedAt: true } },
      },
    })
    const repairs = await liveRepairsByLine(db, found.flatMap((row) => row.lines.filter((line) => line.disposition === 'REPAIR').map((line) => line.id)))
    const noted = new Set(found.length > 0 ? (await db.ddt.findMany({ where: { sourceType: 'ReturnAuthorisation', sourceId: { in: found.map((row) => row.id) }, cancellations: { none: {} } }, select: { sourceId: true } })).map((row) => row.sourceId) : [])
    const sold = await soldFactsOf(db, found.flatMap((row) => row.lines.filter((line) => line.disposition === 'REPLACE' || line.disposition === 'SIZE_EXCHANGE')))
    const candidates = found.flatMap((row): AttentionCandidate[] => {
      const pieces = (lineIds: ReadonlySet<string>) => row.lines.filter((line) => lineIds.has(line.id))
      const waits: [Turn, typeof row.lines][] = []
      const undecided = row.lines.filter((line) => line.grade !== null && line.disposition === null)
      if (undecided.length > 0) waits.push(['DECIDE', undecided])
      for (const warning of closeWarningsFor(row.lines, repairs, noted.has(row.id))) {
        const lines = pieces(new Set(warning.lineIds))
        // One replacement order for each return, and only of garments it can name: else the press would be refused, and the row would never go.
        if (warning.code === 'REPLACE_WITHOUT_ORDER' && (row.replacementOrderId !== null || lines.some((line) => !line.size || !sold.get(lineKeyOf(line))?.orderLine))) continue
        waits.push([TURN_OF[warning.code], lines])
      }
      const scope = { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }
      return waits.filter(([turn]) => RIGHTS[turn].every((right) => can(viewer.actor, right, scope))).map(([turn, lines]) => ({
        kind: 'RETURN_TURN',
        state: turn,
        subKey: turn,
        severity: 'MEDIUM',
        record: { type: 'ReturnAuthorisation', id: row.id, label: row.number },
        scope,
        ...returnTurnWords(turn, {
          number: customerRefOf('RETURN', row.customerSeq) ?? row.number,
          customer: row.party.tradeName ?? row.party.legalName,
          count: lines.reduce((sum, line) => sum + line.receivedQuantity - (turn === 'REPAIR' ? (repairs.get(line.id) ?? 0) : 0), 0),
        }),
        due: null,
        since: lines.map((line) => line.updatedAt).reduce((first, at) => (at < first ? at : first)),
        act: RIGHTS[turn].slice(0, 1),
      }))
    })
    const mine = capped(candidates.sort((a, b) => a.since.getTime() - b.since.getTime()), SOURCE_LIMIT)
    return { kind: 'RETURN_TURN', candidates: mine.rows, complete: mine.complete && found.length < MAX_RETURNS }
  })
