import type { LogRow } from '../../../../../lib/change-log/model'

/** The tabs of the order's page that hold what a question to the customer is about. */
export type QuestionTab = 'changes' | 'production' | 'money'

/**
 * Where a row of "What changed" about a question leads: an open one to what waits for the customer, an answered one to where its answer counts (the
 * price: Money; a new date: the dates; a design, a sample, a changed order: the customer's agreement). A question that was taken back stands nowhere.
 */
export function questionDoorOf({ question, action }: Pick<LogRow, 'question' | 'action'>, tab: (id: QuestionTab) => string): string | null {
  if (!question || action === 'QUESTION_TAKEN_BACK') return null
  if (question.open || question.kind === 'COUNTER_OFFER') return `${tab('changes')}#waiting`
  if (question.kind === 'ORDER_PRICE') return `${tab('money')}#totals`
  if (question.kind === 'REPROMISE') return `${tab('production')}#dates`
  return `${tab('changes')}#confirmation`
}
