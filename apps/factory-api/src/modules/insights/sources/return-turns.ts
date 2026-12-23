import { actingPermission, type AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { returnTurnWords } from '@nexus/factory-domain/insights/words'
import { SHIPPING_DDT_ISSUE } from '@nexus/factory-domain/shipping/permissions'
import { SALES_REPAIRS_MANAGE } from '@nexus/factory-domain/sales/repairs/permissions'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { SALES_RETURNS_DECIDE } from '@nexus/factory-domain/sales/returns/permissions'
import type { CloseWarningCode } from '@nexus/factory-domain/sales/returns/rules'
import { returnWall } from '../../sales/returns/bar'
import { closeWarningsFor, liveRepairsByLine } from '../../sales/returns/store'
import { capped, SOURCE_LIMIT, type Source } from './common'

/**
 * Whose turn is it with a return whose goods are here: one row for each act that waits, for whoever may do that act — decide what was looked at,
 * order the replacement, make the repair, write the transport document of what goes back as it came. What waits is what the return's own page says
 * (its closeWarnings), so a row is gone with the act. What nobody looked at yet is RETURN_TO_INSPECT.
 */
type Turn = Parameters<typeof returnTurnWords>[0]

/** The most returns with goods here one read looks at. */
const MAX_RETURNS = 1000
const RIGHTS = { DECIDE: SALES_RETURNS_DECIDE, REPLACE: SALES_RETURNS_DECIDE, REPAIR: SALES_REPAIRS_MANAGE, NOTE: SHIPPING_DDT_ISSUE } as const satisfies Record<Turn, string>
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
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: MAX_RETURNS,
      select: {
        id: true, number: true, customerSeq: true, companyId: true, siteId: true, partyId: true, replacementOrderId: true,
        party: { select: { tradeName: true, legalName: true } },
        lines: { where: { removedAt: null, receivedQuantity: { gt: 0 } }, select: { id: true, seq: true, receivedQuantity: true, grade: true, disposition: true, goodsOutcome: true, replacementLineId: true, updatedAt: true } },
      },
    })
    const repairs = await liveRepairsByLine(db, found.flatMap((row) => row.lines.filter((line) => line.disposition === 'REPAIR').map((line) => line.id)))
    const noted = new Set(found.length > 0 ? (await db.ddt.findMany({ where: { sourceType: 'ReturnAuthorisation', sourceId: { in: found.map((row) => row.id) }, cancellations: { none: {} } }, select: { sourceId: true } })).map((row) => row.sourceId) : [])
    const candidates = found.flatMap((row): AttentionCandidate[] => {
      const pieces = (lineIds: ReadonlySet<string>) => row.lines.filter((line) => lineIds.has(line.id))
      const waits: [Turn, typeof row.lines][] = []
      const undecided = row.lines.filter((line) => line.grade !== null && line.disposition === null)
      if (undecided.length > 0) waits.push(['DECIDE', undecided])
      for (const warning of closeWarningsFor(row.lines, repairs, noted.has(row.id))) {
        // One replacement order for each return: once it is there, its page orders no second one.
        if (warning.code !== 'REPLACE_WITHOUT_ORDER' || row.replacementOrderId === null) waits.push([TURN_OF[warning.code], pieces(new Set(warning.lineIds))])
      }
      const scope = { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }
      return waits.map(([turn, lines]) => ({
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
        act: [RIGHTS[turn]],
      }))
    })
    const mine = capped(candidates.filter((row) => actingPermission(viewer, row) !== null), SOURCE_LIMIT)
    return { kind: 'RETURN_TURN', candidates: mine.rows, complete: mine.complete && found.length < MAX_RETURNS }
  })
