import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { FILES_READ, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { excerptOf } from '@nexus/factory-domain/threads/rules'
import { changeSummary, encodeCursor, mergeNewestFirst, type TimelineKind } from '@nexus/factory-domain/threads/timeline'
import type { CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { workerGatesFor, workersAmong } from '../../modules/people/privacy/worker-gate'
import { AUDIT_READ, AUDIT_SCOPE_COLUMNS, historyRowsReached } from '../audit/read' // PR-1, FR-1m: historyRowsReached
import { wallGarmentValues } from '../audit/garment-wall' // FR-1e (review S3)
import { heardBy, NOT_OF_A_PAYMENT, wallMoneyWords, type RecordReach } from '../audit/money-words'
import type { TimelineEntryView } from './contract'
import { afterCursor, contextOf, cursorOf, officeRecord, type RecordRef } from './threads'
// B-W2b-371: a record type's thread gate (a rider's profile: sales.measurements.view).
import { mayOnThread } from './records'
import { namedFilesOn, readableLinesOn } from './file-sight' // session 6 (N22)
import { wordsWhere } from './designer-wall' // the designer's wall
import { readsCustomerWords } from './records'
import { customerNameFor, faceChannel, inOwnLanguage, writtenFor } from './reader-words'
import { orderWallHolds } from './order-wall' // owb- po2.4: the designer wall on an order's thread
// B-W2b-399: the field lines of a change.
import { fieldLinesOf } from './timeline/field-lines'
// B-TH-072: a project's linked news.
import { linkedNewsOf } from '../../modules/product/projects/news'
// ---- B-TH-079: the audience view, erased messages, an inbound mail's skipped files, mail waiting for a person, what the view hides.
import type { FeedAudience } from '@nexus/factory-domain/threads/timeline'
import { erasedAmong, feedAudienceWhere, skippedPartsOf, waitingMailOf, type WaitingMail } from './feed-depth'
import { deletionsOf, notHiddenFor } from './chat/deleted' // owr-s1-2 (R18): deleted for everyone / for me
import { authorFacesOf } from './chat/faces' // owr-s1-2: the writers' Face keys
import { readsErasedText } from '@nexus/factory-domain/threads/chat/rules' // owr-s1-2 (D1 a)
import { newToReaderWhere } from './reads'
// ---- end B-TH-079

/**
 * The record's timeline (feature COL-002; A2 SCR-006): one feed, newest first, of
 *   message   the messages of the record's thread (internal notes and shared mail alike: the timeline is office only)
 *   change    the record's audit rows: what was done, by whom, its status move and the names of the fields it changed;
 *             the values (before, after, reason) only for a reader with audit.read over the row, money only with its
 *             grain (the app's grain filter on grainedJson), and a money field is not even named without it
 *   file      the record's files, when each became available (a reader with files.read; session 6 N22: only a file they may open —
 *             one that shows prices for a person who sees prices, a measurement sheet with sales.measurements.view)
 * with filter chips (`kinds`). Nothing is stored for it: each source is read after the cursor (limit + 1 rows) and the
 * three are merged by (time, id). The record must be one the reader may see the thread of (can(threads.read)).
 *
 * A floor worker stays behind the site's PERFORMANCE gate (B-W2b-F4, worker-gate.ts): with the gate not open a floor actor's
 * row and a worker's message carry no id and no name (`actorHidden`, `authorHidden`: the row says a person did it), and the
 * values of a row that is a floor actor's or names a worker are not served: an audit row can name the worker in them even when
 * it was written as the system (a floor note). An office user's actor stays. GET /audit is another read and stays as it is.
 */

type Positioned<Entry> = { readonly at: Date; readonly id: string; readonly entry: Entry }

/** Every id in an audit row's values, at any depth. */
function idsIn(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') {
    if (isUuid(value)) found.add(value)
  } else if (Array.isArray(value)) {
    for (const entry of value) idsIn(entry, found)
  } else if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) idsIn(entry, found)
  }
  return found
}

export async function readTimeline(
  caller: CommandCaller,
  record: RecordRef,
  query: { readonly kinds: readonly TimelineKind[]; readonly cursor?: string | undefined; readonly limit: number; /* B-TH-079 */ readonly audience?: FeedAudience | undefined },
): Promise<{ entries: TimelineEntryView[]; nextCursor: string | null; hiddenNew: number; waitingMail: WaitingMail | null }> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const cursor = cursorOf(query.cursor)
  const kinds = new Set(query.kinds)
  const take = query.limit + 1
  const held = heldGrains(actor)
  const newest = (field: string) => [{ [field]: 'desc' as const }, { id: 'desc' as const }]
  const audience: FeedAudience = query.audience ?? 'ALL' // B-TH-079

  return caller.withClient(async (client) => {
    const { thread, scope } = await officeRecord(client, record)
    if (!mayOnThread(actor, THREADS_READ, record.type, scope)) throw new NotFoundError('Record not found.')
    if (!(await orderWallHolds(client, context, record, scope))) throw new NotFoundError('Record not found.') // owb- po2.4 (R20)
    const words = wordsWhere(actor, record.type, scope) // the designer's wall
    const customer = await customerNameFor(client, actor, record.type, scope) // the name that stands for the customer's people
    const sources: Positioned<TimelineEntryView>[][] = []

    const messages =
      kinds.has('message') && thread
        ? await client.message.findMany({
            where: { AND: [{ threadId: thread.id }, feedAudienceWhere(audience) /* B-TH-079 */, afterCursor(cursor, 'at') as Prisma.MessageWhereInput, notHiddenFor(context.actorId) /* owr-s1-2 */, await readableLinesOn(client, { actor, office: true }, thread.id) /* session 6 (N22) */, words] },
            orderBy: newest('at') as Prisma.MessageOrderByWithRelationInput[],
            take,
            select: { id: true, at: true, direction: true, audience: true, channel: true, authorKind: true, authorId: true, authorName: true, bodyText: true, attachmentFileIds: true, /* owr-s1-2 */ eventKey: true },
          })
        : []
    // Money, by the rule of an order's own history (../audit/money-words): asked over this record, as its thread is.
    const reach: RecordReach = (right) => mayOnThread(actor, right, record.type, scope)
    // FR-1e (review S3): a garment's links and the days they filled, only for a person who reaches the garment's customers.
    const changes = kinds.has('change')
      ? await wallGarmentValues(client, actor, await wallMoneyWords(client, actor, await client.auditLog.findMany({
          where: {
            AND: [
              scopeWhere(actor, THREADS_READ, AUDIT_SCOPE_COLUMNS) as Prisma.AuditLogWhereInput,
              { recordType: record.type, recordId: record.id },
              ...(heardBy(reach, scope.companyId ?? null) ? [] : [NOT_OF_A_PAYMENT]),
              afterCursor(cursor, 'at') as Prisma.AuditLogWhereInput,
            ],
          },
          orderBy: newest('at') as Prisma.AuditLogOrderByWithRelationInput[],
          take,
          select: { id: true, at: true, audience: true, actorId: true, companyId: true, siteId: true, partyId: true, action: true, recordType: true, recordId: true, before: true, after: true, reason: true },
        }), reach))
      : []

    // Who stays behind the gate on this page: one look at the workers, one read of each site's gate.
    // PR-1 (the audit wall): a row of no party (every office and system row) shows its values only to a person who reads the record's
    // whole history (audit/read.ts historyRowsReached, as GET /audit/:recordType/:recordId): a certificate no brand holds names its
    // model and the customers' styles it covers, a change order its style — a person limited to other customers reads that a field
    // changed, never to what.
    const readsRow = (row: (typeof changes)[number]) => can(actor, AUDIT_READ, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId })
    // FR-1m (review F-L2): per row, at the row's company (a grant of every customer at one company opens that company's rows only).
    const reached: (companyId: string | null) => boolean = changes.some((row) => row.partyId === null && readsRow(row)) ? await historyRowsReached(client, actor, record.type, record.id) : () => false
    const detailed = (row: (typeof changes)[number]) => readsRow(row) && (row.partyId !== null || reached(row.companyId))
    const valueIds = new Map(changes.filter(detailed).map((row) => [row.id, idsIn([row.before, row.after])]))
    const workers = await workersAmong(client, [...valueIds.values()].flatMap((ids) => [...ids]))
    const onTheFloor = (row: (typeof changes)[number]) => row.audience === 'FLOOR' || [...(valueIds.get(row.id) ?? [])].some((id) => workers.has(id))
    const siteOf = (row: (typeof changes)[number]) => row.siteId ?? scope.siteId
    const gates = await workerGatesFor(client, [...(messages.some((row) => row.authorKind === 'WORKER') ? [scope.siteId] : []), ...changes.filter(onTheFloor).map(siteOf)])

    // ---- B-TH-079: which messages of the page were erased (privacy), and the files an inbound mail did not keep.
    const erased = await erasedAmong(client, messages)
    const skipped = await skippedPartsOf(client, messages)
    // ---- end B-TH-079
    // ---- owr-s1-2 (R18, D1 a): the page's messages deleted for everyone: blanked; the Owner (threads.erased.read) alone reads who and the text.
    const gone = (await deletionsOf(client, { userId: null }, messages.map((row) => row.id))).erased
    const readsText = gone.size > 0 && readsErasedText(actor, scope)
    const goneByIds = readsText ? [...new Set([...gone.values()].flatMap((mark) => mark.byId ?? []))] : []
    const goneBy = new Map((goneByIds.length > 0 ? await client.user.findMany({ where: { id: { in: goneByIds } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName] as const))
    // The writers' Face keys (the profile route's; the office names everybody, a portal post by who posted it).
    const told = (await inOwnLanguage(client, context.actorId, messages)).map((row) => writtenFor(row, customer)) // as this reader reads them (./reader-words.ts)
    const faced = messages.length > 0 ? await authorFacesOf(client, { door: 'OFFICE', userId: context.actorId, partyId: null, companyName: null }, told.map((row) => ({ id: row.id, authorKind: row.authorKind, authorName: row.authorName, channel: faceChannel(row, customer), quiet: row.eventKey !== null, authorId: row.authorId })), [], new Date()) : null
    // ---- end owr-s1-2
    if (kinds.has('message') && thread) {
      sources.push(
        told.map((row) => {
          const authorHidden = row.authorKind === 'WORKER' && !gates.at(scope.siteId).open
          return {
            at: row.at,
            id: row.id,
            entry: {
              kind: 'message',
              id: row.id,
              at: toUtcIso(row.at),
              direction: row.direction,
              audience: row.audience,
              channel: row.channel,
              author: { kind: row.authorKind, id: authorHidden ? null : row.authorId, name: authorHidden ? null : row.authorName },
              authorHidden,
              authorFaceKey: authorHidden ? null : (faced?.keys.get(row.id) ?? null), // owr-s1-2
              excerpt: gone.has(row.id) ? '' : excerptOf(row.bodyText), // owr-s1-2: deleted for everyone
              attachmentCount: gone.has(row.id) ? 0 : row.attachmentFileIds.length,
              erased: erased.has(row.id), // B-TH-079
              skippedAttachments: skipped.get(row.id) ?? [], // B-TH-079
              // owr-s1-2 (R18, D1 a): when, and for the Owner alone who and the old text.
              ...(gone.has(row.id) ? { deleted: { at: toUtcIso(gone.get(row.id)!.at), ...(readsText ? { byName: goneBy.get(gone.get(row.id)!.byId ?? '') ?? null } : {}) }, ...(readsText ? { deletedText: row.bodyText } : {}) } : {}),
            },
          }
        }),
      )
    }

    // B-W2b-399: the office people who made the changes, by name ("by Marco"); a floor worker never (the gate above).
    const officeActors = [...new Set(changes.filter((row) => row.audience === 'OFFICE').map((row) => row.actorId))]
    const actorNames = new Map(
      officeActors.length > 0 ? (await client.user.findMany({ where: { id: { in: officeActors } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName] as const) : [],
    )

    if (kinds.has('change')) {
      sources.push(
        changes.map((row) => {
          const summary = changeSummary(row.before, row.after, held)
          const details = detailed(row)
          const who = gates.at(siteOf(row))
          const author = who.author(row.actorId, row.audience === 'FLOOR')
          const values = details && (who.open || !onTheFloor(row))
          // B-W2b-399 (PLT-076): the field lines "price 480 → 520 by Marco, 10:42" between the comments.
          const lines = fieldLinesOf(row.before, row.after, { held, values, unheldMoney: 'omit' })
          return {
            at: row.at,
            id: row.id,
            entry: {
              kind: 'change',
              id: row.id,
              at: toUtcIso(row.at),
              action: row.action,
              actor: { audience: row.audience, id: author.id, name: row.audience === 'OFFICE' && author.id ? (actorNames.get(author.id) ?? null) : null },
              actorHidden: author.hidden,
              status: summary.status,
              fields: summary.fields,
              lines,
              before: values ? (row.before ?? null) : null,
              after: values ? (row.after ?? null) : null,
              reason: details ? row.reason : null,
            },
          }
        }),
      )
    }

    if (kinds.has('file')) {
      const rows = await client.storedFile.findMany({
        where: {
          AND: [
            scopeWhere(actor, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput,
            { recordType: record.type, recordId: record.id, availableAt: { not: null } },
            afterCursor(cursor, 'availableAt') as Prisma.StoredFileWhereInput,
            await namedFilesOn(client, actor, { type: record.type, id: record.id, companyId: scope.companyId ?? null }), // session 6 (N22)
          ],
        },
        orderBy: newest('availableAt') as Prisma.StoredFileOrderByWithRelationInput[],
        take,
        select: { id: true, availableAt: true, kind: true, originalName: true, status: true, visibility: true },
      })
      sources.push(
        rows.map((row) => ({
          at: row.availableAt!,
          id: row.id,
          entry: { kind: 'file', id: row.id, at: toUtcIso(row.availableAt!), fileKind: row.kind, originalName: row.originalName, status: row.status, visibility: row.visibility },
        })),
      )
    }

    // ---- B-TH-072 (threads plan TH-5, PROJ-G17): a project's linked news, only when asked (View ▾ Linked news), each line only of a
    // linked record this reader may open itself (modules/product/projects/news.ts); merged here, never copied into the thread.
    if (kinds.has('linked') && record.type === 'Project') sources.push(await linkedNewsOf(client, actor, record.id, cursor, take))
    // ---- end B-TH-072

    const { items, more } = mergeNewestFirst(sources, query.limit)
    const last = items.at(-1)
    // ---- B-TH-079: the messages new to the reader that this view hides (a view left on never hides news: "Show all"), counted on the
    // first page only; and the mail for this conversation that waits for a person.
    let hiddenNew = 0
    if (thread && !cursor && (audience !== 'ALL' || !kinds.has('message'))) {
      const shown: Prisma.MessageWhereInput = kinds.has('message') ? feedAudienceWhere(audience) : { id: { in: [] } }
      hiddenNew = await client.message.count({ where: { AND: [await newToReaderWhere(client, thread.id, { userId: context.actorId, office: true }), { NOT: shown }, words] } })
    }
    const waitingMail = thread && readsCustomerWords(actor, record.type, scope) ? await waitingMailOf(client, actor, thread.id) : null
    return { entries: items.map((item) => item.entry), nextCursor: more && last ? encodeCursor(last) : null, hiddenNew, waitingMail }
    // ---- end B-TH-079
  })
}
