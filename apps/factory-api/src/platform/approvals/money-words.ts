import type { Prisma } from '@nexus/factory-db'
import { READS_PRICE_WORDS } from '@nexus/factory-domain/sales/orders/money-waits'
import { actorOf, type OfficeContext } from '../../core/context'
import { FOR_CUSTOMER, moneyRequests } from '../audit/money-words'
import { recordReach } from '../audit/read'
import type { HistoryLine } from './history/source'
import { isApprover, type HeldApproverRole, type Reader } from './store'

/** Where a quote keeps its own looks at the price (./history/registry). */
const QUOTE_LOOK = 'QuoteApproval'

interface Asked {
  /** One request: its own words are held also when its history has no line. */
  readonly id?: string
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string | null
}

/** Does this person read prices, or have the order in hand, for the record a request is about? */
async function readsWordsOf(db: Reader, context: OfficeContext, record: Asked): Promise<boolean> {
  const reach = await recordReach(db, actorOf(context), record.recordType, record.recordId)
  return reach !== null && READS_PRICE_WORDS.some((right) => reach(right, record.companyId))
}

/** What was typed for a decision in a customer's name, on the request for the second yes. */
const TYPED_FIELDS: ReadonlySet<string> = new Set(['answer', 'reason', 'overrideReason'])
/** The change a request asks for, without the words that were typed with it. */
export function withoutTypedChanges(preview: Prisma.JsonValue): Prisma.JsonValue {
  if (preview === null || typeof preview !== 'object' || Array.isArray(preview) || !Array.isArray(preview.changes)) return preview
  return { ...preview, changes: preview.changes.filter((change) => !(change !== null && typeof change === 'object' && !Array.isArray(change) && typeof change.field === 'string' && TYPED_FIELDS.has(change.field))) }
}

/**
 * The lines of a record's requests as this person reads them. What was typed at a request about an order's price or a customer's credit is read by who
 * typed it, who asked, who decides or decided it (not of an answer in the name of a customer: that is decided by who reads prices), and who reads prices or has the order in hand (as in the log: ../audit/money-words). For others the
 * line stays, without its words.
 */
export async function requestLinesFor(db: Reader, context: OfficeContext, roles: readonly HeldApproverRole[], record: Asked, lines: readonly HistoryLine[]): Promise<{ readonly lines: HistoryLine[]; /** The requests whose words this person does not read. */ readonly held: ReadonlySet<string> }> {
  const me = context.actorId
  const ids = [...new Set([...(record.id ? [record.id] : []), ...lines.flatMap((line) => (line.taskId === null ? [] : [line.taskId]))])]
  const ofMoney = [...(await moneyRequests(db, ids))]
  const tasks = ofMoney.length === 0 ? [] : await db.approvalTask.findMany({
    where: { id: { in: ofMoney } },
    select: { id: true, kind: true, requestedById: true, createdById: true, decidedById: true, approverUserId: true, approverRoleId: true, companyId: true, siteId: true },
  })
  const others = tasks.filter((task) => ![task.requestedById, task.createdById].includes(me) && (task.kind === FOR_CUSTOMER || (task.decidedById !== me && !isApprover(task, me, roles))))
  const quotes = lines.some((line) => line.source === QUOTE_LOOK)
  if ((others.length === 0 && !quotes) || (await readsWordsOf(db, context, record))) return { lines: [...lines], held: new Set() }
  const held = new Set(others.map((task) => task.id))
  return { lines: lines.map((line) => (line.byId !== me && (line.source === QUOTE_LOOK || (line.taskId !== null && held.has(line.taskId))) ? { ...line, words: null } : line)), held }
}
