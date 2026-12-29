/**
 * A shared link is opened, and a report goes out by mail, without a person whose rights could be asked. So their maker is asked, each time
 * anew and for the question that is stored then: who lost the right, or left the business, shows no money any more, and a report that
 * somebody changed since shows only what the maker may see. One without a maker (nobody wrote them down before) shows no money, until a
 * person with the right says "Show money here too": from then on it is theirs.
 */
import { FIELDS } from '@nexus/shared/permissions'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { WorkspaceError } from '../../lib/workspace-context.js'
import { creatorRights } from '../export/export-rights.js'
import { createWorkspaceService } from '../workspace.service.js'
import { lacks, type Sees } from './ads-report-rights.js'
import { hiddenNumbers, type ReportQuery } from './ads-report-runner.service.js'
import { normalizeQuery, toReportQuery, type SavedQuery } from './ads-saved-reports.service.js'

/** Stands in a link when nobody wrote down who made it. */
export const NO_MAKER = 'default-user'
const known = (maker: string | null | undefined): string | null => (maker && maker !== NO_MAKER ? maker : null)

/** What the maker may see today in this business. Nobody known, or one who left it: no money. */
export async function seesOfMaker(maker: string | null | undefined): Promise<Sees> {
  const now = await creatorRights(known(maker), workspaceIdForQuery())
  return (right) => now.isOwner || now.permissions.has(FIELDS.financialsView) || now.permissions.has(right)
}

/**
 * Who made this can no longer act in this business: they left it, or their account is closed. Nobody written down: not known, so no. Off where
 * permissions are not enforced, as in `creatorRights`.
 */
export async function makerLeft(maker: string | null | undefined): Promise<boolean> {
  const id = known(maker), profiles = process.env.NEXUS_WORKSPACES_ENABLED === '1'
  if (!id || (!profiles && process.env.NEXUS_RBAC_MODE !== 'enforce')) return false
  if (!profiles) return (await prisma.userProfile.findUnique({ where: { id }, select: { status: true } }))?.status !== 'active'
  const business = workspaceIdForQuery()
  if (!business) return true
  try { await createWorkspaceService(prisma).membership(id, business); return false } catch (e) { if (e instanceof WorkspaceError) return true; throw e }
}
/** Their name, for the people of this business. */
async function nameOf(id: string): Promise<string> { const p = await prisma.userProfile.findUnique({ where: { id }, select: { displayName: true, email: true } }); return p?.displayName || p?.email || 'Who made it' }
export const leftWords = async (maker: string): Promise<string> => `${await nameOf(maker)} is not in this business any more`

/** The numbers that stay hidden, and why: for the people of this business, who see the list of the links and mails. */
export interface HiddenHere { numbers: string[]; why: string }
export async function hiddenHere(query: ReportQuery, maker: string | null | undefined, sees: Sees): Promise<HiddenHere | null> {
  const numbers = await hiddenNumbers(query, sees), id = known(maker)
  if (!numbers.length) return null
  return { numbers, why: id ? `${await nameOf(id)} may not see money (any more)` : 'Nobody wrote down who made it' }
}

const NEEDS = 'You need the permission to see money for this. It would show'
/** Null: this person may see all numbers of this question. Else why it is refused. */
export async function refusalFor(query: ReportQuery, sees: Sees): Promise<string | null> { const no = lacks(sees).length ? await hiddenNumbers(query, sees) : []; return no.length ? `${NEEDS} ${no.join(', ')}.` : null }

const mailOf = (id: string) => prisma.reportSchedule.findUnique({ where: { id }, select: { savedReport: { select: { query: true } } } })
/** Null: this person may make a mail of this report. */
export async function reportRefusal(sees: Sees, savedReportId: string | null | undefined): Promise<string | null> {
  const saved = savedReportId ? await prisma.savedReport.findUnique({ where: { id: savedReportId }, select: { query: true } }) : null
  return saved ? refusalFor(toReportQuery(saved.query as unknown as SavedQuery, 1), sees) : null
}
/** Null: this person may change this mail, send it now, or make it theirs. */
export async function mailRefusal(sees: Sees, scheduleId: string): Promise<string | null> { const mail = await mailOf(scheduleId); return mail ? refusalFor(toReportQuery(mail.savedReport.query as unknown as SavedQuery, 1), sees) : null }
/** Another question for a report that goes out by mail: asked about exactly the one that will be stored. One that cannot be stored is refused by the save. */
export async function changeRefusal(sees: Sees, savedReportId: string, query: unknown): Promise<string | null> {
  if (!lacks(sees).length || !(await prisma.reportSchedule.count({ where: { savedReportId } }))) return null
  let stored: SavedQuery
  try { stored = normalizeQuery(query as SavedQuery) } catch { return null }
  return refusalFor(toReportQuery(stored, 1), sees)
}

/**
 * "Show money here too": a person who may see all of its numbers becomes the maker of this mail. Null: it is gone. Where nothing is hidden it
 * stays with its maker: else somebody without the right could take it, and money that is added later would be hidden for all who get it.
 */
export async function takeMail(id: string, person: string | null): Promise<{ ok: true } | null> {
  const mail = await prisma.reportSchedule.findUnique({ where: { id }, select: { createdBy: true, savedReport: { select: { query: true } } } })
  if (!mail) return null
  if (await hiddenHere(toReportQuery(mail.savedReport.query as unknown as SavedQuery, 1), mail.createdBy, await seesOfMaker(mail.createdBy))) await prisma.reportSchedule.updateMany({ where: { id }, data: { createdBy: person } })
  return { ok: true }
}
