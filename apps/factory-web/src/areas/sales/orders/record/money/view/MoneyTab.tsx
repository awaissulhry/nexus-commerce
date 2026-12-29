'use client'

import type { Order } from '../../../api'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { InvoicesSection } from './InvoicesSection'
import { MarginSection } from './MarginSection' // F-SA-230 → F-OM-302: Margin is Money's last section, in the kit
import { MoneyHead } from './MoneyHead'
import { MoneyMore } from './MoneyMore' // owr-s2-37a step 4: the tab's ONE More menu
import { PaymentsSection } from './PaymentsSection'
import { PriceCheckSection } from './PriceCheckSection' // F-CP-142 → F-OM-301: moved here, in the kit
import { TotalsSection } from './TotalsSection'
import { PaidTooMuch } from './FlowMoney' // owb-of6 step 3: "Paid too much" (owr-s4-f9: the notices are in Payments)
import { moneyTotalOf, paidTooMuchOf } from '../../band/model'
import { InvoiceWaitsSlot } from '../../../../../_shared/invoice-waits/slot'
import { VatCheckSlot } from '../../../../../_shared/vat-check/slot'
import './money.css'

/**
 * F-OM-101 (order MONEY tab, 10-design §1; 18-lead-settles L6) — the tab's LAYOUT, and only that (moved from view/MoneyTab.tsx). Its
 * root is the Production kit's size container (`fw-pt`, production.css, which the kit imports: every section chooses by the room the
 * tab has, never the screen, so the thread dock opening or closing re-lays it at once). Under the tab's one answer line (MoneyHead:
 * the money wall said ONCE), five sections that STACK at every width (money/layout.ts MONEY_SECTIONS): Totals (#totals) · Payments
 * (#payments; #deposit and #schedule land there) · Invoices & credit notes (#invoices, invoices.view) · Price check (#price-check,
 * the price grain) · Margin (#margin, the margin grain). Each section is its own file (money/view/*); the hand windows are mounted
 * once by the page (MoneyDialogs, OrderRecordView).
 */
export function MoneyTab({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const over = model.can.price ? paidTooMuchOf({ total: moneyTotalOf(order), paid: order.money?.paid, neverBilled: order.money?.neverBilled, credited: order.money?.credited, writtenOff: order.money?.writtenOff }) : null // owb-of6; gh-s1-money-tab (C8)
  return (
    <div className="fw-pt fw-om">
      {/* owr-s2-37a step 4 (look round 6 S2-15): on the design face the cards draw no ⋯ — their acts are in the tab's ONE More menu (D12). */}
      <MoneyHead order={order} model={model} doors={model.flow ? <MoneyMore order={order} model={model} actions={actions} /> : undefined} />
      {/* VAT 0 holds only while the customer's number is proven: said before anything is paid, with both ways on. */}
      <VatCheckSlot orderId={order.id} version={order.version} />
      {/* A paid deposit whose invoice cannot be made: why, and the place that cures it. */}
      <InvoiceWaitsSlot orderId={order.id} version={order.version} />
      {/* owr-s2-4 step 4 (O15): "Taking out… · Undo" — gh-s1-money-tab (C9): drawn in the page's notices (OrderRecordView), on every tab. */}
      <TotalsSection order={order} model={model} actions={actions} />
      {/* owb-of6 step 3 (design § 5m): the total went below what is paid — the price grain only. */}
      {over !== null ? <PaidTooMuch over={over} currency={order.currency} /> : null}
      <PaymentsSection order={order} model={model} actions={actions} />
      {/* owr-s2-16 (look round 2 S2-15; prototype rec.js moneyTab secGrid): on the real page Invoices & credit notes | Price check side by
          side (a pair of the kit, one under the other in a narrow tab); a design case keeps them stacked. */}
      {model.flow && model.can.price ? (
        <div className="fw-pt-pairs">
          <InvoicesSection order={order} model={model} actions={actions} />
          <PriceCheckSection order={order} model={model} actions={actions} />
        </div>
      ) : (
        <>
          <InvoicesSection order={order} model={model} actions={actions} />
          {/* F-CP-142 → F-OM-301: hidden without the price grain — the tab's head says the money wall once: */ model.can.price && <PriceCheckSection order={order} model={model} actions={actions} />}
        </>
      )}
      {/* F-SA-230 → F-OM-302: hidden without the margin grain: */ model.can.margin && <MarginSection order={order} model={model} actions={actions} />}
    </div>
  )
}
