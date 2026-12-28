/**
 * One setting of a business: "New invoices and takings count shipping and discounts" (Insights › Tax). OFF for every business,
 * also for one made later, until a person turns it on.
 *
 *   OFF   an invoice, its XML, a credit note and a day of takings say the goods at their full price, as Nexus always did
 *         (fiscal-paper.ts drawUnkeptPaper, corrispettivi.service.ts oldTakingsOf). Such a number keeps no sums
 *   ON    they say what the buyer paid, with shipping and discounts, and a number keeps its sums
 *
 * Invoices and credit notes follow the setting from the press on. Takings follow it from the NEXT day on, so no day is counted
 * in two ways. A number never changes, whatever the setting does later; a day between "on" and "off" keeps its sums too.
 *
 * Stored on the business: `takingsRuleFrom` (null = off; else the first day of takings) and `takingsRulePast` (the times it was
 * on before). Only a person changes it: insights/paper-rule-switch.ts.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { workspaceIdForQuery } from '../lib/workspace-context.js'

export interface PaperRule {
  on: boolean
  /** The first day of takings that counts shipping and discounts (YYYY-MM-DD); null while it is off. */
  takingsFrom: string | null
  /** The times it was on before: from that day, until the day before `until`. */
  past: Array<{ from: string; until: string }>
}

const dayText = (at: Date) => at.toISOString().slice(0, 10)
const spans = (value: unknown): PaperRule['past'] => (Array.isArray(value) ? value.filter((s): s is PaperRule['past'][number] => typeof s?.from === 'string' && typeof s?.until === 'string') : [])

/** The setting of this business now. Inside a transaction give it the transaction: a number follows the setting of its moment. */
export async function paperRule(db: Pick<Prisma.TransactionClient, 'workspace'> = prisma): Promise<PaperRule> {
  const row = await db.workspace.findUnique({ where: { id: workspaceIdForQuery() }, select: { takingsRuleFrom: true, takingsRulePast: true } })
  return { on: !!row?.takingsRuleFrom, takingsFrom: row?.takingsRuleFrom ? dayText(row.takingsRuleFrom) : null, past: spans(row?.takingsRulePast) }
}

/** Do the takings of this day count what the buyers paid? */
export const countsWhatWasPaid = (rule: PaperRule, day: string): boolean =>
  (rule.takingsFrom !== null && day >= rule.takingsFrom) || rule.past.some((p) => day >= p.from && day < p.until)
