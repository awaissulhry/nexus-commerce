/** Channels › Activity › Export: the rows of the filter on the screen as a file, the newest first. No message bodies, no keys. */
import { csv } from '../pricing/prices/prices-file.js'
import { listActivity, PAGE_MAX, type ActivityQuery } from './activity.js'

export const FILE_ROWS = 10_000
const KIND_WORDS = { push: 'Push', call: 'Call', incoming: 'Incoming', job: 'Job' } as const

export async function activityCsv(q: ActivityQuery, viewer: string | null, now = new Date()): Promise<{ name: string; csv: string }> {
  const rows: Array<Array<string | number | null>> = []
  for (let page = 1; rows.length < FILE_ROWS; page++) {
    const { rows: found, total } = await listActivity({ ...q, page, pageSize: PAGE_MAX }, viewer, now)
    rows.push(...found.map((r) => [r.at, KIND_WORDS[r.kind], r.title, r.detail, r.what.change ? `${r.what.change.from ?? ''} > ${r.what.change.to ?? ''}` : '', r.what.change?.currency ?? '', r.what.words, r.place, r.word, r.tries, r.who?.name ?? '']))
    if (found.length === 0 || rows.length >= total) break
  }
  return { name: `activity-${now.toISOString().slice(0, 10)}.csv`, csv: csv(['When (UTC)', 'Kind', 'Product, order or job', 'Detail', 'From > to', 'Currency', 'What happened', 'Channel', 'Result', 'Tries', 'Started by'], rows.slice(0, FILE_ROWS)) }
}
