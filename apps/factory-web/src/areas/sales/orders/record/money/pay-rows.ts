import type { PlanAct, PlanModel, PlanRow } from './plan'

/**
 * owr-s2-37a step 4 (look round 6 S2-15; prototype rec.js:663-673 moneyTab "Payments") — the payment plan on the design face, from the
 * SAME plan (plan.ts: its acts, rights and holds unchanged):
 *  - ask   the head's ONE button "Ask <customer> for the payment" (rec.js:673 `payAskAgain`): the first open row's "Send the page" — the
 *          customer's pay page is how the factory asks for the money. That row no longer repeats it.
 *  - rows  each row's ONE act is "Record a payment…" where the plan offers it (rec.js:664 `opay`), else the plan's own pick (Accept short
 *          first when it is the ONE act; Open for payment; Record payment… on its invoice); the other acts stay in the row's own menu.
 * A closed or cancelled order: no ask, the rows as the plan made them (no act on any row).
 */
export interface DesignPlan {
  readonly ask: { readonly row: PlanRow; readonly act: PlanAct } | null
  readonly rows: readonly PlanRow[]
}

const AFTER_RECORD: readonly PlanAct['id'][] = ['open', 'payInvoice']

export function designPlanOf(plan: Pick<PlanModel, 'rows' | 'final'>): DesignPlan {
  if (plan.final) return { ask: null, rows: plan.rows }
  let ask: DesignPlan['ask'] = null
  const rows: PlanRow[] = []
  for (const row of plan.rows) {
    const acts = [row.act, ...row.more].filter((act): act is PlanAct => act !== null)
    const send: PlanAct | undefined = ask === null && !row.done ? acts.find((act) => act.id === 'send') : undefined
    if (send) ask = { row, act: send }
    const left = acts.filter((act) => act !== send)
    const own = row.act && row.act !== send ? row.act : null
    const act = own?.id === 'ACCEPT_SHORT' ? own : (left.find((entry) => entry.id === 'record') ?? own ?? left.find((entry) => AFTER_RECORD.includes(entry.id)) ?? null)
    rows.push({ ...row, act, more: left.filter((entry) => entry !== act) })
  }
  return { ask, rows }
}
