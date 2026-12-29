import type { WorkOrderStatus } from '../../planning/explode'

const IN_ITALIAN: Readonly<Record<WorkOrderStatus, string>> = Object.freeze({
  DRAFT: 'ancora in bozza',
  RELEASED: 'rilasciato',
  IN_PROGRESS: 'in lavorazione',
  COMPLETED: 'completato',
  CLOSED: 'chiuso',
  CANCELLED: 'annullato',
  ON_HOLD: 'in sospeso',
})

/** How a work order stands, inside an Italian sentence: "L’ordine di lavoro WO-1 è in sospeso: …". */
export const workOrderIs = (status: string): string => IN_ITALIAN[status as WorkOrderStatus] ?? 'in un altro stato'
