/**
 * Outbound — an order the channel calls "not paid" (06-3). It is never blocked: a label for it is bought after one question.
 * The words of the question for one press; `notPaidOk` in the body of the purchase is the person's yes, and the API refuses
 * with NOT_PAID without it (services/fulfillment/shipment.service.ts).
 */
import { NOT_PAID_QUESTION } from '@nexus/shared/orders'

export const NOT_PAID_CODE = 'NOT_PAID'

/** For the design system's confirm (`useActionConfirm`). `count` > 1: several labels in one press, `of` them not paid. */
export function notPaidAsk(ref: string | null, count = 1, of = count) {
  return {
    level: 'confirm' as const,
    title: count === 1 ? (ref ? `Order ${ref} is not paid yet` : NOT_PAID_QUESTION.title) : `${of} of these ${count} orders ${of === 1 ? 'is' : 'are'} not paid yet`,
    consequences: [count === 1 ? NOT_PAID_QUESTION.words : 'The channel says: not paid. Are they paid on delivery, or do you know that the money came? Then print the labels.'],
    confirmLabel: count === 1 ? NOT_PAID_QUESTION.yes : 'Print the labels',
  }
}
/** The question is answered: the purchase says so. */
export const paidOrNot = <T extends object>(body: T, notPaid: boolean | undefined): T & { notPaidOk?: true } => (notPaid ? { ...body, notPaidOk: true } : body)
