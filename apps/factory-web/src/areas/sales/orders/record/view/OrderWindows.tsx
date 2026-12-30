'use client'

import { OrderDialogs } from './Dialogs'
import { OrderActWindows } from '../band/ActWindows'
import { PrintAgainWindow } from '../print/PrintAgainWindow'
import { StepWindow } from '../../step/StepWindow'
import { TakeBackWindow } from '../take-back/TakeBackWindow'
import { ConfirmWaitingWindow } from '../../draft/ConfirmWaitingWindow'
import { FloorDoneWindow } from './production/FloorAsks'
import { WaitsWindow } from '../../../../../lib/order-waits/view/WaitsWindow'
import { MoneyDialogs } from '../money/view/MoneyDialogs'
import { RequestDoorWindow } from '../../../../home/approvals/requests/view/RequestReview'
import { DepthDialogs } from '../../depth/view/DepthDialogs'
import { ZoomPage } from './overview/ZoomPage'
import { WorkOrderActsDialogs } from '../../../../../lib/production/work-order-acts/view/WorkOrderActsDialogs'
import { NewWorkOrderDialog } from '../../../../production/work-orders/view/NewWorkOrderDialog'
import { WorkOrderChangeReview } from '../../../../home/approvals/work-order-changes/view/WorkOrderChangeReview'
import { DeclineDialog } from '../links/view/OrderLinks'
import { AssignSupervisorDialog } from '../../../../_shared/production-supervisor/view/AssignSupervisorDialog'
import { NoteDialog } from '../../../../production/_shared/notes/view/NoteDialog'
import { GateDialogs } from '../../../../planning/milestones/view/GateDialogs'
import { MilestoneDialog } from '../../../../planning/milestones/view/MilestoneDialog'
import { RefuseYesDialog } from '../../depth/view/DepthBand'
import { useToast } from '@nexus/ui/components'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { orderTitleWith } from '../../../../../lib/order-cells/order-title'
import { WithMessages } from '../../../../../record-panels/i18n'
import { NAMESPACE as PLANNING } from '../../../../planning/milestones/model'
import type { MilestonesActions, MilestonesModel } from '../../../../planning/milestones/view-model'
import type { Order } from '../../api'
import type { BandActKind, NextStep } from '../../model'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'

/** The windows that the page itself opens (the others are open in its model). */
export interface OrderWindowsAsked {
  readonly act: BandActKind | null
  readonly again: boolean
  readonly step: boolean
  readonly back: boolean
  readonly confirm: boolean
}

export interface OrderWindowsProps {
  readonly order: Order
  readonly model: OrderRecordModel
  readonly actions?: OrderRecordActions | undefined
  readonly subject: string | null
  /** The band's next step: "It arrived" knows its shipment. */
  readonly step: NextStep
  readonly asked: OrderWindowsAsked
  readonly close: (which: keyof OrderWindowsAsked) => void
}

/**
 * Every window of the order's page, mounted once for all its tabs, all closed when the page opens. Their program is large and comes when the page stands
 * (order-parts.later.ts); `anyWindowAsked` (order-parts-asked.ts) says when one is wanted sooner: a new window gets its line there.
 */
export function OrderWindows({ order, model, actions, subject, step, asked, close }: OrderWindowsProps) {
  const { toast } = useToast()
  return (
    <>
      <OrderDialogs order={order} model={model} actions={actions} />
      {/* owb-of5 step 1: the band's ONE act opens S3's window (the base's stubs, mounted once for the page). */}
      <OrderActWindows open={asked.act} onClose={() => close('act')} companyId={order.companyId} orderId={order.id} onPrintStarted={actions?.onPrintStarted} {...(actions?.onReload ? { onDone: actions.onReload } : {})} deliver={step.kind === 'deliver' && step.shipmentId ? { shipmentId: step.shipmentId, onChanged: actions?.onReload, onMarkDelivered: () => actions?.shipmentsTab?.onAct?.(step.shipmentId as string, 'delivered') } : null} />
      {/* owr-s2-f3 (rows 5, 16): a waiting row's Print again… (S3's ONE window, the order's: every page and card ticked) and the design
          desk's "Done — tell the worker", mounted once for the page. */}
      <PrintAgainWindow open={asked.again} onClose={() => close('again')} companyId={order.companyId} orderId={order.id} />
      {/* N16 (Session 3): Move to a step… — the ONE window (the ⋯ opens it), mounted once for the page. */}
      {asked.step && (
        <StepWindow
          open
          onClose={() => close('step')}
          orders={[{ id: order.id, number: order.number, status: order.status, version: order.version, hand: order.stepByHand?.step ?? null, subject }]}
          customers={order.party ? [customerNameOf(order.party)] : []}
          prefix={model.prefix}
          onDone={(words) => {
            close('step')
            toast(words, 'success')
            actions?.onReload?.()
          }}
        />
      )}
      {asked.back ? <TakeBackWindow orderId={order.id} number={order.number} onClose={() => close('back')} onDone={() => actions?.onReload?.()} /> : null}
      {asked.confirm ? (
        <ConfirmWaitingWindow
          orderId={order.id}
          subtitle={[orderTitleWith(order.number, subject), order.party ? customerNameOf(order.party) : null].filter(Boolean).join(' · ')}
          requested={order.requestedDate ?? null}
          onClose={() => close('confirm')}
          onConfirmed={() => actions?.onReload?.()}
        />
      ) : null}
      <FloorDoneWindow model={model.floorAsks} actions={actions?.floorAsks} />
      {/* N14 (owner round 2026-12-17, Session 3): "Things that wait" — the ONE window, mounted once for the page. */}
      {model.page ? (
        <WaitsWindow
          model={{ open: model.page.waits.open, side: 'office', order: order.number, subject, other: model.page.waits.other, waits: model.page.waits.rows }}
          actions={{ onClose: model.page.waits.onClose, doors: model.page.waits.doors, ...(model.page.waits.onAllChanges ? { onAllChanges: model.page.waits.onAllChanges } : {}) }}
        />
      ) : null}
      {/* F-OM-101 / 201: the payment plan's windows (Waive…, Open for payment, every hand act, Undo this payment…), mounted ONCE for the
          page — the GateDialogs pattern. */}
      <MoneyDialogs order={order} model={model} actions={actions} />
      {/* F-OP-101: Refuse… of an open yes (the page's one dialog slot). */}
      {model.dialog?.kind === 'refuseYes' && <RefuseYesDialog order={order} model={model} actions={{ onDialog: () => actions?.onDialog?.(null), yes: actions?.yes }} />}
      {/* F-SA-243: the ONE review window (Home › Approvals' own) opened on this page from its doors; Esc returns to the same tab. */}
      {model.requestDoor && <RequestDoorWindow door={model.requestDoor.parts} />}
      {model.depth && <DepthDialogs order={order} model={model.depth} actions={actions?.depth} prefix={model.prefix} />}
      {/* owr-s1-32 (the full list's row 2): "Zoom…" from the file viewer — the design's big page window at that design page, any tab. */}
      {model.zoomAt && model.mockupPages ? <ZoomPage pagesRead={model.mockupPages} fileId={model.zoomAt} onClose={() => actions?.onZoomClose?.()} /> : null}
      {/* F-OP-116: the work-order rows' dialogs, once for the page (a row's ⋯, the waiting list's "Lift the customer's pause…"), and
          the ONE decide window of a work-order change (Approvals' own; opened by the page's state, Esc returns here). */}
      {model.workOrderActs && <WorkOrderActsDialogs model={model.workOrderActs} actions={actions?.workOrderActs} />}
      {/* F-OP-102 (F-OP-112): Make work orders… — the band's primary, the ⋯ and Production's card open the one dialog here. */}
      {/* op-fx4: the dialog is production's (useT('production')): the page brings that catalogue with it, as ProductionTab does —
          without it the dialog showed its keys (new.title, new.create). */}
      {model.makeWorkOrders?.dialog && (
        <WithMessages namespaces={['production']}>
          <NewWorkOrderDialog model={model.makeWorkOrders.dialog} can={model.makeWorkOrders.can} actions={actions?.makeWorkOrders?.dialog} />
        </WithMessages>
      )}
      {model.orderChanges?.review && (
        <WorkOrderChangeReview
          review={model.orderChanges.review}
          prefix={model.prefix}
          offline={model.liveState === 'offline'}
          busy={model.orderChanges.busy}
          nav={{ ids: (model.orderChanges.list?.value ?? []).filter((change) => change.status === 'PROPOSED').map((change) => change.id), onOpen: actions?.orderChanges?.onOpen }}
          actions={actions?.orderChanges}
        />
      )}
      <DeclineDialog model={model.links} actions={actions?.links} />
      {/* F-PT-202: Planning's own gate dialogs and a step's window (MilestoneDialog), mounted ONCE for the page — Overview › Next dates
          and Production › Dates & plan open the same ones (use-gate-acts' one-order model). */}
      {model.gateActs && (model.gateActs.dialog || model.gateActs.controls.open) ? <GateWindows model={model.gateActs} actions={actions?.gateActs} /> : null}
      {/* F-SA-230: the production lane's own dialogs, mounted as they are. */}
      {model.people?.assign && <AssignSupervisorDialog model={model.people.assign} actions={actions?.people?.assign} />}
      {model.people?.note && <NoteDialog model={model.people.note} actions={actions?.people?.note} />}
    </>
  )
}

/** F-PT-202: Planning's dialogs in Planning's own words (its catalogue), for the page's one gate model (exported for its tests). */
export function GateWindows({ model, actions }: { model: MilestonesModel; actions?: MilestonesActions }) {
  return (
    <WithMessages namespaces={[PLANNING]}>
      <GateWindowsInner model={model} actions={actions} />
    </WithMessages>
  )
}

function GateWindowsInner({ model, actions }: { model: MilestonesModel; actions?: MilestonesActions }) {
  const p = useT(PLANNING)
  const locale = useLocale()
  return (
    <>
      <GateDialogs model={model} actions={actions} words={{ t: p, locale }} />
      <MilestoneDialog model={model} actions={actions} words={{ t: p, locale }} />
    </>
  )
}
