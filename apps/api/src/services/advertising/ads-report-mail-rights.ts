/**
 * A report that goes out by mail has no reader whose rights could be asked. So the person who sends it, or who changes a report that is
 * sent, is asked: nobody can send themselves a number they may not see.
 */
import prisma from '../../db.js'
import { lacks, type Sees } from './ads-report-rights.js'
import { runReport } from './ads-report-runner.service.js'
import { toReportQuery, type SavedQuery } from './ads-saved-reports.service.js'

/** The numbers of this report that the person may not see, by name. */
async function unseen(query: unknown, sees: Sees): Promise<string[]> {
  if (!lacks(sees).length) return []
  return (await runReport(toReportQuery(query as SavedQuery, 1, 1), sees)).columns.filter((c) => c.hidden).map((c) => c.label)
}
const NEEDS = 'You need the permission to see money for this: the mail of the report would show'

/** Null: this person may send it. */
export async function mailRefusal(sees: Sees, savedReportId: string | null | undefined): Promise<string | null> {
  const saved = savedReportId ? await prisma.savedReport.findUnique({ where: { id: savedReportId }, select: { query: true } }) : null, no = saved ? await unseen(saved.query, sees) : []
  return no.length ? `${NEEDS} ${no.join(', ')}.` : null
}
export const reportOfSchedule = async (id: string): Promise<string | null> => (await prisma.reportSchedule.findUnique({ where: { id }, select: { savedReportId: true } }))?.savedReportId ?? null
/** Another query for a report that is sent by mail. */
export async function mailedChange(sees: Sees, savedReportId: string, query: unknown): Promise<string | null> {
  if (!lacks(sees).length || !(await prisma.reportSchedule.count({ where: { savedReportId } }))) return null
  const saved = await prisma.savedReport.findUnique({ where: { id: savedReportId }, select: { query: true } }), no = await unseen({ ...((saved?.query ?? {}) as object), ...((query ?? {}) as object) }, sees)
  return no.length ? `${NEEDS} ${no.join(', ')}.` : null
}
