'use client'

import { WithMessages } from '../../../../../record-panels/i18n'
import type { Order } from '../../api'
import type { OrderRecordActions, OrderRecordModel } from '../record-model'
// ---- F-PT-101 … F-PT-105 (order PRODUCTION tab, W1): the layout, Production now, Work orders (one file per section, view/production) ----
import { NowSection } from './production/NowSection'
import { WorkOrdersSection } from './production/WorkOrdersSection'
import { DatesSection } from './production/DatesSection' // F-PT-201 … 204: Dates, Milestones and Promise moves in one section
import { ProblemsSection } from './production/ProblemsSection' // F-PT-301 / 302: holds, what waits for an answer, quality
import { MakeToSection } from './production/MakeToSection' // F-PT-401 / 402: our pattern and the customer's tech pack
import { MaterialsSection } from './production/MaterialsSection' // F-PT-303: the customer's goods and what we buy, missing first
import { BasketWindowProvider } from './production/basket-window' // owr-a-f8b (row 26): the tab's ONE basket window
import { TODAY_NS } from '../../../../home/today/orders-now/model' // owr-a-f8b (rows 29, 30): the floor's problem words (P core.js:69-75)
import { PlanFold } from './production/PlanFold'
import './production/production.css'
// ---- end F-PT-101
// ---- owb-b5 (w5.5): the slots other sessions fill (each draws nothing until its owner fills its own file)
import { FromTheFloorPart } from '../../../../production/baskets/parts/FromTheFloorPart' // S5 (owb-fl9)
import { WhoHadItPart } from '../../../../production/history/parts/WhoHadItPart' // S5 N26: Who had it
import { OrderStructurePart } from '../../../../production/order-structures/parts/OrderStructurePart' // S3 (owb-ss8)
import { OrderTeamPart } from '../../../../production/teams/parts/OrderTeamPart' // S3 (owb-ss7)
import { RouteOfEachLinePart } from '../../../../products/_shared/parts/RouteOfEachLinePart' // S4 (owb-pd6)
import { useLineLabels } from '../../../../../lib/order-lines/line-label' // owr-a-f15b (W10): a line's name
// ---- end owb-b5

/** The readiness words are the production lane's (`production-work-orders` readiness.*), reused in place. */
const WORK_ORDERS_NS = 'production-work-orders'

/**
 * F-PT-101 (order PRODUCTION tab, 10-design §1; 18-lead-settles L10) — the tab's LAYOUT, and only that: its root is a size container
 * (production.css: every section chooses by the room the tab has, never the screen — the thread dock opening or closing re-lays it
 * at once), the six sections top to bottom with their addresses: Production now (#now) · Work orders (#work-orders) · Dates & plan
 * (#dates) · Problems & holds (#holds) | What we make it to (#specs) — side by side from 900 px — · Materials (#materials). Each
 * section is its own file (view/production/*). F-PT-403: the old cards are gone (one path per job).
 */
export function ProductionTab({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const lineLabels = useLineLabels(order.lines) // owr-a-f15b (F15 W10; P prod.js:284 lineLabel): Route of each line names a line "Race suit 1"
  return (
    <WithMessages namespaces={[WORK_ORDERS_NS, 'production' /* F-SA-235 · F-PT-102: the health's and the stages' words */, 'stock' /* fx5 #12: the unit words */, TODAY_NS /* owr-a-f8b: Today's problem words, the same as P's */]}>
      {/* owr-a-f8b (row 26; P rec.js:443, :450): Production now's "Open the problem" and a Baskets row open the SAME basket window. */}
      <BasketWindowProvider model={model} actions={actions}>
        <div className="fw-pt">
          {model.flow ? (
            // The real page has four parts: where each basket is · problems and holds | the team and who had it · plan and material (folded; an
            // address that points into it opens it).
            <>
              <div className="fw-pt-one">
                <NowSection order={order} model={model} actions={actions} />
                <WorkOrdersSection order={order} model={model} actions={actions} />
              </div>
              <div className="fw-pt-pairs fw-pt-cols">
                <div className="fw-pt-col">
                  <ProblemsSection order={order} model={model} actions={actions} />
                </div>
                <div className="fw-pt-col fw-pt-one">
                  <OrderTeamPart companyId={order.companyId} orderId={order.id} />
                  <WhoHadItPart prefix={model.prefix} orderId={order.id} />
                </div>
              </div>
              <PlanFold>
                <DatesSection order={order} model={model} actions={actions} />
                <MaterialsSection order={order} model={model} actions={actions} />
                <MakeToSection order={order} model={model} actions={actions} />
                <RouteOfEachLinePart companyId={order.companyId} orderId={order.id} lineLabels={lineLabels} />
                <OrderStructurePart companyId={order.companyId} orderId={order.id} />
                <FromTheFloorPart companyId={order.companyId} orderId={order.id} />
              </PlanFold>
            </>
          ) : (
            <>
              <NowSection order={order} model={model} actions={actions} />
              <WorkOrdersSection order={order} model={model} actions={actions} />
              <WhoHadItPart prefix={model.prefix} orderId={order.id} />
              <FromTheFloorPart companyId={order.companyId} orderId={order.id} />
              <DatesSection order={order} model={model} actions={actions} />
              {/* F-PT-101 (L10): Problems & holds and What we make it to, a pair by the tab's room. */}
              <div className="fw-pt-pairs">
                <ProblemsSection order={order} model={model} actions={actions} />
                <MakeToSection order={order} model={model} actions={actions} />
              </div>
              <MaterialsSection order={order} model={model} actions={actions} />
              <OrderStructurePart companyId={order.companyId} orderId={order.id} />
              <OrderTeamPart companyId={order.companyId} orderId={order.id} />
              <RouteOfEachLinePart companyId={order.companyId} orderId={order.id} lineLabels={lineLabels} />
            </>
          )}
        </div>
      </BasketWindowProvider>
    </WithMessages>
  )
}
