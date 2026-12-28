import type { LineStatus, PublishLine, PublishRun } from './imagesApi'

/** The sends of a product in words (2026-12-24): a line for each place of each press, and what the channel said. Pure. */
export const isOpen = (run: Pick<PublishRun, 'status'> | null | undefined) => run?.status === 'WAITING' || run?.status === 'WORKING'
const count = (lines: readonly PublishLine[], ...of: LineStatus[]) => lines.filter(l => of.includes(l.status)).length
export const isDone = (line: Pick<PublishLine, 'status'>) => line.status !== 'WAITING' && line.status !== 'SENDING'

export interface SentPlace { key: string; place: string; channel: PublishLine['channel']; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'; words: string; lines: PublishLine[]; bad: PublishLine[]; done: number; open: boolean }
/** What happened to one place in one send. "Live" is only said when Nexus saw the photos there. */
export function sentPlaces(run: PublishRun): SentPlace[] {
  return [...new Set(run.lines.map(l => l.key))].map(key => {
    const lines = run.lines.filter(l => l.key === key), n = lines.length, amazon = lines[0].channel === 'AMAZON', unit = (k: number) => amazon ? `${k} of ${n} SKU${n === 1 ? '' : 's'}` : ''
    const open = count(lines, 'WAITING', 'SENDING'), failed = count(lines, 'FAILED'), lost = count(lines, 'UNKNOWN'), stopped = count(lines, 'STOPPED'), sent = count(lines, 'SENT'), live = count(lines, 'LIVE'), same = count(lines, 'SAME')
    const say = (all: string, some: string, k: number) => amazon && k < n ? `${unit(k)} ${some}` : amazon && n > 1 ? `${n} SKUs ${some}` : all
    const words = open ? isOpen(run) ? `Sending ${n - open} of ${n}` : 'Not finished'
      : [failed && say('Not sent', 'failed', failed), lost && say('No clear answer', 'without a clear answer', lost), stopped && say('Stopped', 'stopped', stopped), sent && say('Sent, not seen on sale yet', 'sent, not seen on sale yet', sent), live && say('Live', 'live', live), same && say('Nothing to change', 'had these photos already', same)].filter(Boolean).join(', ')
    return { key, place: lines[0].place, channel: lines[0].channel, lines, bad: lines.filter(l => l.canRetry && l.status !== 'STOPPED'), done: n - open, open: open > 0, tone: open ? 'info' : failed || lost ? 'danger' : stopped ? 'warning' : sent ? 'info' : live ? 'success' : 'neutral', words }
  })
}
/** Said when the send is over, once. */
export function runWords(run: PublishRun): { tone: 'success' | 'danger' | 'info'; text: string } {
  const places = sentPlaces(run), bad = places.filter(p => p.bad.length)
  if (bad.length) return { tone: 'danger', text: `${bad.length === 1 && bad[0].bad.length < bad[0].lines.length ? `${bad[0].bad.length} SKU${bad[0].bad.length === 1 ? '' : 's'}` : 'The photos'} did not reach ${bad.map(p => p.place).join(', ')}. Look why, then try again.` }
  if (run.status === 'STOPPED') return { tone: 'info', text: 'The rest of the send is stopped. What was sent stays sent.' }
  return { tone: 'success', text: `The photos are sent to ${places.map(p => p.place).join(', ')}. Nexus looks again in a few minutes if buyers see them.` }
}
