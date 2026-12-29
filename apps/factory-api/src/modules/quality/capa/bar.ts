import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { CapaPriority, CapaStatus, CapaType } from '@nexus/factory-domain/quality/capa/rules'
import { CAPA_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { type GroupToday, onItsDay } from '../../../core/today'

type Where = Prisma.CapaWhereInput

/** A CAPA not closed yet. */
export const OPEN_CAPA: Where = { status: { notIn: ['CLOSED', 'CANCELLED'] } }

/** N33 — the filter bar of Corrective actions: the where its list, its tiles and its file share. */
export const capaBar = (actor: Actor, term: string | undefined, /** Each on the clock of its company. */ clock: GroupToday): Where =>
  filterWhere<typeof CAPA_FILTERS, Where>(CAPA_FILTERS, asksOf(actor, CAPA_FILTERS, term), {
    status: ({ values }) => ({ status: { in: values as CapaStatus[] } }),
    type: ({ values }) => ({ type: { in: values as CapaType[] } }),
    priority: ({ values }) => ({ priority: { in: values as CapaPriority[] } }),
    customer: ({ values }) => ({ customerId: { in: [...values] } }),
    owner: ({ values }) => ({ ownerId: { in: [...values] } }),
    source: ({ values }) => ({ sources: { some: { recordType: { in: [...values] } } } }),
    // Every CAPA has its day: "no date" finds none.
    due: (ask) => onItsDay<Where>(clock, (today) => dayWhere<Where>(ask, { today, column: (dueOn) => (dueOn ? { dueOn } : { id: { in: [] } }), open: OPEN_CAPA })),
  })
