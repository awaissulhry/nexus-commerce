import { createElement, type ReactElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { ORDER_BY_HAND, ORDER_MANY_PRINTED, ORDER_ONE, ORDER_ONE_PRINTED, ORDER_STARTED, RULES, STRUCTURES } from '../fixtures'
import { orderPartOf, rulesOf } from '../model'
import { CustomerStructurePartView, OrderStructurePartView, type CustomerStructurePartViewModel, type OrderStructurePartViewModel } from '../view/Parts'

/**
 * owb-ss-lm4b — the order's part "Order structure" and the customer's part "How its orders are handled" in the design index
 * (`/design/SCR-owb-order-structure-parts`), as the prototype's rules.js structSec and custStructSec: one structure by a rule (its route,
 * team, people), several kept after the first print, one kept (what it kept: owb-ss-lm4c), by hand; the customer's rules and the rules
 * for every customer, none. Made-up data.
 */

const { open } = rulesOf(RULES)
const HREF = '/w/demo/production/order-structures'
type Model = { readonly order?: OrderStructurePartViewModel; readonly customer?: CustomerStructurePartViewModel }

function PartsPreview({ model }: { model: Model }): ReactElement {
  return createElement('div', null, model.order ? createElement(OrderStructurePartView, { model: model.order }) : null, model.customer ? createElement(CustomerStructurePartView, { model: model.customer }) : null)
}

const orderPart = (read: typeof ORDER_ONE): Model => ({ order: { state: 'ready', problem: null, part: orderPartOf(read), rules: open, structures: STRUCTURES, pageHref: HREF } })
const customerPart = (rules: CustomerStructurePartViewModel['rules']): Model => ({ customer: { state: 'ready', problem: null, rules, all: open, structures: STRUCTURES, write: true, pageHref: HREF } })

export const designScreen = defineDesignScreen<Model>({
  screen: 'SCR-owb-order-structure-parts',
  title: 'Order structure on the order, How its orders are handled on the customer (owb-ss-lm4b)',
  view: PartsPreview,
  cases: [
    { id: 'order-one', label: 'One structure by a rule: its route, team and people; Another structure for this order…', model: orderPart(ORDER_ONE) },
    { id: 'order-printed', label: 'Two structures, kept since the work started: How the rules read it', model: orderPart(ORDER_MANY_PRINTED) },
    { id: 'order-started', label: 'An order in work that kept nothing: it started before the rules (owb-ss-lm4d)', model: orderPart(ORDER_STARTED) },
    { id: 'order-kept', label: 'One structure kept at the first print: its kept steps, teams and people (owb-ss-lm4c, R18/R19)', model: orderPart(ORDER_ONE_PRINTED) },
    { id: 'order-by-hand', label: 'The normal way, chosen by hand: Back to the rules', model: orderPart(ORDER_BY_HAND) },
    { id: 'customer-rules', label: 'The customer: two rules for it and one for every customer', model: customerPart([open[0]!, open[1]!]) },
    { id: 'customer-none', label: 'No rule names the customer', model: customerPart([]) },
  ],
})
