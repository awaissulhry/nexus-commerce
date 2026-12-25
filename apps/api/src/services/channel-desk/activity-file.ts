/** Channels › Activity › Export: the rows of the filter on the screen as a file, the newest first. No message bodies, no keys. */
import prisma from '../../db.js'
import { csv } from '../pricing/prices/prices-file.js'
import { listActivity, PAGE_MAX, type ActivityQuery } from './activity.js'

export const FILE_ROWS = 10_000
const KIND_WORDS = { push: 'Push', call: 'Call', incoming: 'Incoming', job: 'Job' } as const

type Cell = string | number | null
/** What a person needs to ask the channel (or a programmer) about a call. They stand behind the columns of the page. */
const CALL_HEAD = ['Market', 'Address', 'Method', 'Answer code', 'Time (ms)', 'Kind of error', 'Error code', 'Error', 'Id of the request here', 'Product id', 'Listing id', 'Order id']
async function callCells(ids: string[]): Promise<Map<string, Cell[]>> {
  const calls = await prisma.outboundApiCallLog.findMany({ where: { id: { in: ids } }, select: { id: true, marketplace: true, endpoint: true, method: true, statusCode: true, latencyMs: true, errorType: true, errorCode: true, errorMessage: true, requestId: true, productId: true, listingId: true, orderId: true } })
  return new Map(calls.map(({ id, ...c }) => [id, [c.marketplace, c.endpoint, c.method, c.statusCode, c.latencyMs, c.errorType, c.errorCode, c.errorMessage, c.requestId, c.productId, c.listingId, c.orderId]]))
}

export async function activityCsv(q: ActivityQuery, viewer: string | null, now = new Date()): Promise<{ name: string; csv: string }> {
  const rows: Cell[][] = []
  // A file of calls has the technical columns too; in a file of pushes, messages or jobs they would all be empty.
  const calls = q.kind === 'call'
  let all = 0
  for (let page = 1; rows.length < FILE_ROWS; page++) {
    const { rows: found, total } = await listActivity({ ...q, page, pageSize: PAGE_MAX }, viewer, now)
    const more = calls ? await callCells(found.map((r) => r.id)) : null
    rows.push(...found.map((r) => [r.at, KIND_WORDS[r.kind], r.title, r.detail, r.what.change ? `${r.what.change.from ?? ''} > ${r.what.change.to ?? ''}` : '', r.what.change?.currency ?? '', r.what.words, r.place, r.word, r.tries, r.who?.name ?? '', ...(more ? more.get(r.id) ?? CALL_HEAD.map(() => null) : [])]))
    all = total
    if (found.length === 0 || rows.length >= total) break
  }
  // A file that holds only the newest rows says so in its name: it may be opened by somebody who did not press the button.
  const name = `activity-${now.toISOString().slice(0, 10)}${all > FILE_ROWS ? `-newest-${FILE_ROWS}-of-${all}` : ''}.csv`
  return { name, csv: csv(['When (UTC)', 'Kind', 'Product, order or job', 'Detail', 'From > to', 'Currency', 'What happened', 'Channel', 'Result', 'Tries', 'Started by', ...(calls ? CALL_HEAD : [])], rows.slice(0, FILE_ROWS)) }
}
