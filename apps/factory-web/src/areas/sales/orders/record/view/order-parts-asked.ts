import type { OrderWindowsProps } from './OrderWindows'

/**
 * What window of the order's page is wanted now (OrderWindows.tsx); null: none. When their program is not here yet it is fetched at once, and a small sign says so: a
 * person who pressed is never left without an answer. A window that is missing in this list still opens, only later and without the sign.
 */
export function windowAsked({ model, asked }: Pick<OrderWindowsProps, 'model' | 'asked'>): unknown {
  const { requestDoor, depth, workOrderActs, gateActs, scheduleSteps, people } = model
  return [
    ...Object.values(asked),
    model.dialog,
    model.floorAsks?.done,
    model.page?.waits.open,
    scheduleSteps?.waiving ?? scheduleSteps?.opening,
    requestDoor && (requestDoor.parts.window.review ?? requestDoor.parts.lift),
    depth && (depth.dialog ?? depth.withdrawAnyway),
    model.zoomAt && model.mockupPages,
    workOrderActs && (workOrderActs.dialog ?? workOrderActs.holdOrder ?? workOrderActs.liftMany),
    model.makeWorkOrders?.dialog,
    model.orderChanges?.review,
    model.links?.state === 'ready' && model.links.decline,
    gateActs && (gateActs.dialog ?? gateActs.controls.open),
    people?.assign ?? people?.note,
  ].find(Boolean) ?? null
}

/** The person sent away the word that it did not come: what the page itself opened is closed again. */
export function closeAsked({ asked, close, actions }: Pick<OrderWindowsProps, 'asked' | 'close' | 'actions'>): void {
  for (const [which, open] of Object.entries(asked)) if (open) close(which as keyof typeof asked)
  actions?.onDialog?.(null)
}
