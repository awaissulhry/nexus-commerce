import type { Prisma } from '@nexus/factory-db'
import { MACHINE_RECORD } from '@nexus/factory-domain/plant/machines/documents'
import type { MachineStatus } from '@nexus/factory-domain/plant/rules'
import { MACHINE_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import type { CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { onItsDay, sitesToday } from '../../../core/today'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'

/**
 * N33 — the filter bar of the machines register, for its list and every tile of it (the status tiles, Checks overdue, No CE). A tile
 * that speaks about a field itself (`without`) does not ask it: pressing it sets that field of the bar.
 */
export async function machineBar(db: Pick<CommandTx, 'storedFile' | 'site'>, context: OfficeContext, term: string | undefined, without?: 'nextCheck' | 'ce'): Promise<Prisma.MachineWhereInput> {
  const asks = new Map([...asksOf(actorOf(context), MACHINE_FILTERS, term)].filter(([key]) => key !== without))
  const ce = choiceOf(asks, 'ce')
  // A file names its record by its id, without a relation: the machines with a declaration on file are read first (a register of hundreds).
  const onFile = ce?.length === 1 ? (await db.storedFile.findMany({ where: { recordType: MACHINE_RECORD, category: 'MACHINE_CE', status: 'AVAILABLE' }, distinct: ['recordId'], select: { recordId: true } })).map((row) => row.recordId) : []
  const clock = asks.has('nextCheck') ? await sitesToday(db, serverClock.now()) : null
  return filterWhere<typeof MACHINE_FILTERS, Prisma.MachineWhereInput>(MACHINE_FILTERS, asks, {
    machineType: ({ values }) => ({ classId: { in: [...values] } }),
    status: ({ values }) => ({ status: { in: values as MachineStatus[] } }),
    workCentre: ({ values }) => ({ workCentreId: { in: [...values] } }),
    line: ({ values }) => ({ station: { is: { lineId: { in: [...values] } } } }),
    // The machine's next check (the column): the first of its plans in force.
    nextCheck: (ask) =>
      onItsDay<Prisma.MachineWhereInput>(clock!, (today) => dayWhere<Prisma.MachineWhereInput>(ask, {
        today,
        column: (value) =>
          value
            ? { checkPlans: { some: { status: 'ACTIVE', nextDueOn: value }, ...(value.gte ? { none: { status: 'ACTIVE', nextDueOn: { lt: value.gte } } } : {}) } }
            : { checkPlans: { none: { status: 'ACTIVE' } } },
      })),
    ce: ({ values }) => (values.length === 2 ? {} : values[0] === 'yes' ? { id: { in: onFile } } : { id: { notIn: onFile } }),
    site: ({ values }) => ({ siteId: { in: [...values] } }),
  })
}

/** The register's search: the asset number, make, model or serial contains it. */
export const machineSearch = (q: string | undefined): Prisma.MachineWhereInput =>
  q ? { OR: (['assetNumber', 'make', 'modelName', 'serialNumber'] as const).map((column) => ({ [column]: { contains: q, mode: 'insensitive' } })) } : {}
