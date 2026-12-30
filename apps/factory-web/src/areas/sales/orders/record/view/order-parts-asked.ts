import type { OrderWindowsProps } from './OrderWindows'

type Asked = Pick<OrderWindowsProps, 'model' | 'actions' | 'asked' | 'close'>

/**
 * Every window of the order's page (OrderWindows.tsx) that may be open: what opens it, and how the page closes it again. When their program is not here yet it
 * is fetched at once, and a small sign says so: a person who pressed is never left without an answer. A window that is missing in this list still opens, only
 * later and without the sign.
 */
function openWindows({ model, actions, asked, close }: Asked): { readonly what: unknown; readonly shut: () => void }[] {
  const { requestDoor, depth, workOrderActs, gateActs, scheduleSteps, people, page, links } = model
  const all: readonly (readonly [unknown, () => void])[] = [
    ...(Object.entries(asked) as [keyof typeof asked, unknown][]).map(([which, open]) => [open, () => close(which)] as const),
    [model.dialog, () => actions?.onDialog?.(null)],
    [model.floorAsks?.done, () => actions?.floorAsks?.onDoneClose?.()],
    [page?.waits.open, () => page?.waits.onClose()],
    [scheduleSteps?.waiving, () => actions?.scheduleSteps?.onWaive?.(null)],
    [scheduleSteps?.opening, () => actions?.scheduleSteps?.onOpen?.(null)],
    [requestDoor?.parts.window.review, () => requestDoor?.parts.window.nav.onOpen?.(null)],
    [requestDoor?.parts.lift, () => requestDoor?.parts.actions?.onLiftClose?.()],
    [depth?.dialog, () => actions?.depth?.onDialog?.(null)],
    [depth?.withdrawAnyway, () => actions?.depth?.onCloseWithdrawAnyway?.()],
    [model.mockupPages && model.zoomAt, () => actions?.onZoomClose?.()],
    [workOrderActs?.dialog, () => actions?.workOrderActs?.onCloseDialog?.()],
    [workOrderActs?.holdOrder, () => actions?.workOrderActs?.onCloseOrderHold?.()],
    [workOrderActs?.liftMany, () => actions?.workOrderActs?.onCloseLiftMany?.()],
    [model.makeWorkOrders?.dialog, () => actions?.makeWorkOrders?.dialog?.onNew?.(false)],
    [model.orderChanges?.review, () => actions?.orderChanges?.onOpen?.(null)],
    [links?.state === 'ready' && links.decline, () => actions?.links?.onDeclineCancel?.()],
    [gateActs?.dialog, () => actions?.gateActs?.onCloseDialog?.()],
    [gateActs?.controls.open, () => actions?.gateActs?.onOpen?.(null)],
    [people?.assign, () => actions?.people?.assign?.onClose?.()],
    [people?.note, () => actions?.people?.note?.onClose?.()],
  ]
  return all.filter(([what]) => Boolean(what)).map(([what, shut]) => ({ what, shut }))
}

/** What window is wanted now; null: none. */
export const windowAsked = (props: Asked): unknown => openWindows(props)[0]?.what ?? null

/** The person sent away the word that it did not come: whatever the page holds open is closed, so the next press asks anew. */
export const closeAsked = (props: Asked): void => openWindows(props).forEach(({ shut }) => shut())
