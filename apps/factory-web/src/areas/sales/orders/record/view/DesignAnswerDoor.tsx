'use client'

import { formatDayTime } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { CustomerOverrideSlot } from '../../../../_shared/customer-override/slot'
import type { Order } from '../../api'
import type { DesignAnswer } from '../band/model'
import { useFlowWords } from '../flow-words'
import type { OrderRecordModel } from '../record-model'

/** So many products are named; the others are counted. */
const NAMED = 3

/** The products an answer is about ("Line 10 · Race suit"); null: all of the order. */
function useProducts(): (answer: DesignAnswer) => string | null {
  const f = useFlowWords()
  return ({ products }) => {
    if (!products || products.length === 0) return null
    const named = products.slice(0, NAMED).map((product) => f('owr.agree.product', { line: product.line, name: product.name }))
    return [...named, ...(products.length > NAMED ? [f('owr.agree.more', { count: products.length - NAMED })] : [])].join(', ')
  }
}

/** "Take back…" beside a yes of the customer to a design, wherever it stands; once it was taken back: "Undo". Only for who may; the page's own part does the rest. */
export function DesignAnswerDoor({ order, model, answer }: { readonly order: Order; readonly model: OrderRecordModel; readonly answer: DesignAnswer }) {
  const products = useProducts()
  if (!model.can.decideForCustomer) return null
  return <CustomerOverrideSlot source={{ requestId: answer.requestId }} customer={order.party ? customerNameOf(order.party) : ''} version={answer.version} about={products(answer)} layout="beside" />
}

/** One yes of the customer to a design in the agreement: of which product, who and when, or that it was taken back, by whom and why; long words keep their own lines, and the button stands under them. */
export function DesignYes({ order, model, answer }: { readonly order: Order; readonly model: OrderRecordModel; readonly answer: DesignAnswer }) {
  const f = useFlowWords()
  const locale = useLocale()
  const about = useProducts()(answer)
  const { back } = answer
  const said = back
    ? f(back.name ? 'owr.agree.takenBack' : 'owr.agree.takenBackUs', { name: back.name ?? '', date: formatDayTime(back.at, { locale }), reason: back.reason })
    : // Their yes the office recorded for them names us, never as theirs.
      answer.ours
      ? f('owr.agree.recordedBy', { name: answer.name, date: formatDayTime(answer.at, { locale }) })
      : `${answer.name} · ${formatDayTime(answer.at, { locale })}`
  return (
    <span className="fw-cov-beside">
      <span>{about ? f('owr.agree.designFor', { products: about, said }) : said}</span>
      <DesignAnswerDoor order={order} model={model} answer={answer} />
    </span>
  )
}
