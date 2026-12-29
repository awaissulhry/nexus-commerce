/**
 * Messages — the list's own rules: what a row says, what a press does to the rows and the counts before the server
 * answers, which chat comes next, and ticks. Pure; the page draws what this says.
 */
import { clockWords } from '@nexus/shared/message-clock'
import { channelName, type HealthView, type SourceView, type ThreadChange, type ThreadCounts, type ThreadRow, type ThreadView, type Tone, type WeekNumbers } from '@nexus/shared/messages'
import { agoWords, minutesWords, momentWords, rowTime } from './timeWords'

export type MainView = 'answer' | 'waiting' | 'drafts' | 'done' | 'all'
/** "Not from buyers" and "Deleted" stand inside All. */
export const mainView = (view: ThreadView): MainView => (view === 'notices' || view === 'deleted' ? 'all' : view)
export const VIEW_TITLES: Record<MainView, string> = {
  answer: 'To answer: the buyer waits for us', waiting: 'Waiting for the buyer, or snoozed', drafts: 'Drafts: they wait for your yes', done: 'Done', all: 'All chats',
}

export interface CloseQuestion { title: string; note: string; lines: Array<{ id: string; name: string; why: string }>; /** The chats that wait for nothing; null = there is none. */ rest: ThreadRow[] | null; yes: string }
/**
 * Before "Done" or "Nothing to do": the chats that still wait for something (the server says what). A closed chat takes its last warning
 * off the order, so the parcel leaves with the old size. null = nothing to ask.
 */
export function closeQuestion(rows: readonly ThreadRow[], change: ThreadChange['change']): CloseQuestion | null {
  const open = change === 'done' || change === 'nothing' ? rows.filter((row) => row.waits) : []
  if (!open.length) return null
  const rest = rows.filter((row) => !row.waits)
  return {
    title: rows.length === 1 ? `Close the chat with ${rows[0].buyer}?` : rest.length ? `${open.length} of these ${howMany(rows.length)} still ${open.length === 1 ? 'waits' : 'wait'} for something` : `These ${howMany(rows.length)} still wait for something`,
    note: 'Nothing reminds you of a closed chat any more, and its order goes on as it was bought.',
    lines: open.map((row) => ({ id: row.id, name: row.buyer, why: row.waits! })), rest: rest.length ? rest : null, yes: rest.length ? (open.length === 1 ? 'Take it along' : 'Take them along') : change === 'done' ? 'Done' : 'Nothing to do',
  }
}

export interface RowClock { words: string; tone: Tone; icon: 'clock' | 'snooze' | null }
/** The top right corner of a row: the running clock, or what the chat waits for, or its time. */
export function rowClock(row: ThreadRow, view: ThreadView, now: Date, redBeforeHours: number | null): RowClock {
  const quiet = (words: string, icon: RowClock['icon'] = null): RowClock => ({ words, tone: 'neutral', icon })
  if (row.snoozedUntil && new Date(row.snoozedUntil) > now) return quiet(`Back ${momentWords(row.snoozedUntil, now)}`, 'snooze')
  if (view === 'drafts' && row.hasDraft) return quiet('Ready to send')
  if (row.clock && row.state === 'TO_ANSWER') {
    const clock = clockWords({ answerBy: new Date(row.clock.answerBy), kind: row.clock.kind }, now, redBeforeHours)
    return { words: clock.words, tone: clock.tone, icon: clock.tone === 'neutral' ? null : 'clock' }
  }
  if (row.state === 'WAITING' && row.lastFrom === 'US' && !row.hasDraft) return quiet(`Asked ${agoWords(row.lastAt, now)}`)
  return quiet(rowTime(row.lastAt, now))
}

/** "Answer: 23 h left" in the chat's head; a closing window says so itself. */
export function headClock(row: ThreadRow, now: Date, redBeforeHours: number | null): RowClock | null {
  if (row.snoozedUntil && new Date(row.snoozedUntil) > now) return { words: `Back ${momentWords(row.snoozedUntil, now)}`, tone: 'neutral', icon: 'snooze' }
  if (!row.clock || row.state !== 'TO_ANSWER') return row.state === 'DONE' ? { words: 'Done', tone: 'neutral', icon: null } : row.state === 'WAITING' ? { words: row.hasDraft ? 'A draft waits for your yes' : 'Waits for the buyer', tone: 'neutral', icon: null } : null
  const clock = clockWords({ answerBy: new Date(row.clock.answerBy), kind: row.clock.kind }, now, redBeforeHours)
  return { words: row.clock.kind === 'WINDOW' ? clock.words : `Answer: ${clock.words}`, tone: clock.tone, icon: null }
}

/** The grey line under the buyer's words: their English, else the product the chat is about. */
export const secondLine = (row: ThreadRow): string => row.wordsEn ?? row.productName ?? row.order?.number ?? ''

/** The whole row for a screen reader; what the eye sees is a tick, a dot, colours and chips. */
export function rowName(row: ThreadRow, clock: RowClock): string {
  const place = `${channelName(row.channel)}${row.market ? ` ${row.market}` : ''}`
  return [row.unread ? 'New.' : '', `${row.buyer},`, `${place}.`, `${clock.words}.`, row.tag ? `${row.tag.words}.` : '', row.words].filter(Boolean).join(' ')
}

// ── What a press does at once ───────────────────────────────────────

/** What stands over a row until the server has it: new fields, or gone from this place of the list. */
export interface Overlay { patch: Partial<ThreadRow>; hidden: boolean }

const shownIn = (row: ThreadRow, view: ThreadView, now: Date): boolean => {
  if (view === 'deleted') return row.deleted
  if (row.deleted) return false
  const asleep = !!row.snoozedUntil && new Date(row.snoozedUntil) > now
  if (view === 'answer') return row.state === 'TO_ANSWER' && !asleep
  if (view === 'waiting') return row.state === 'WAITING' || (row.state === 'TO_ANSWER' && asleep)
  if (view === 'drafts') return row.hasDraft
  if (view === 'done') return row.state === 'DONE'
  return true
}

export function changeOn(row: ThreadRow, change: ThreadChange, people: (userId: string) => string = () => 'Somebody'): Partial<ThreadRow> {
  switch (change.change) {
    case 'read': return { unread: 0 }
    case 'unread': return { unread: Math.max(1, row.unread) }
    case 'done': return { state: 'DONE', doneAs: 'DONE', unread: 0, clock: null, snoozedUntil: null }
    case 'nothing': return { state: 'DONE', doneAs: 'NOTHING_TO_DO', unread: 0, clock: null, snoozedUntil: null }
    case 'open': return { state: 'TO_ANSWER', doneAs: null }
    case 'snooze': return { snoozedUntil: change.until }
    case 'assign': return { assignedTo: change.userId ? { id: change.userId, name: people(change.userId) } : null }
    case 'topic': return { topic: change.topic }
    case 'link': return {}
  }
}
export function overlayOf(row: ThreadRow, change: ThreadChange, view: ThreadView, now: Date, people?: (userId: string) => string): Overlay {
  const patch = changeOn(row, change, people)
  return { patch, hidden: !shownIn({ ...row, ...patch }, view, now) }
}
export function drawn(rows: readonly ThreadRow[], overlays: ReadonlyMap<string, Overlay>): ThreadRow[] {
  if (overlays.size === 0) return rows as ThreadRow[]
  return rows.flatMap((row) => { const over = overlays.get(row.id); return !over ? [row] : over.hidden ? [] : [{ ...row, ...over.patch }] })
}
/** The numbers on the tabs while a press is on its way. A row the page never read changes nothing. */
export function countsWith(counts: ThreadCounts, rows: readonly ThreadRow[], overlays: ReadonlyMap<string, Overlay>, now: Date): ThreadCounts {
  if (overlays.size === 0) return counts
  const next = { ...counts }
  for (const row of rows) {
    const over = overlays.get(row.id)
    if (!over || row.kind !== 'BUYER') continue
    const after = { ...row, ...over.patch }
    for (const view of ['answer', 'waiting', 'drafts', 'done', 'all', 'deleted'] as const) {
      const step = Number(shownIn(after, view, now)) - Number(shownIn(row, view, now))
      next[view] = Math.max(0, next[view] + step)
    }
  }
  return next
}

// ── Moving and ticking ──────────────────────────────────────────────

/** J and K: the chat `by` rows further. With nothing open: the first one. Null = there is none further. */
export function nextChat(rows: readonly Pick<ThreadRow, 'id'>[], current: string | null, by: number): string | null {
  if (rows.length === 0) return null
  const index = rows.findIndex((row) => row.id === current)
  if (index < 0) return rows[0].id
  return rows[index + by]?.id ?? null
}
/** The chat that opens when these leave the list: the one after them, else the one before. */
export function chatAfter(rows: readonly Pick<ThreadRow, 'id'>[], leaving: readonly string[], current: string | null): string | null {
  if (!current || !leaving.includes(current)) return current
  const index = rows.findIndex((row) => row.id === current)
  if (index < 0) return rows.find((row) => !leaving.includes(row.id))?.id ?? null
  return rows.slice(index + 1).find((row) => !leaving.includes(row.id))?.id ?? rows.slice(0, index).reverse().find((row) => !leaving.includes(row.id))?.id ?? null
}
/** A tick; with Shift every row between the last tick and this one takes the same state. */
export function tick(rows: readonly Pick<ThreadRow, 'id'>[], ticked: readonly string[], id: string, last: string | null, shift: boolean): string[] {
  const on = !ticked.includes(id)
  const from = shift && last ? rows.findIndex((row) => row.id === last) : -1
  const to = rows.findIndex((row) => row.id === id)
  const touched = from >= 0 && to >= 0 ? rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.id) : [id]
  return on ? [...new Set([...ticked, ...touched])] : ticked.filter((x) => !touched.includes(x))
}
export const howMany = (count: number): string => `${count.toLocaleString('en-GB')} ${count === 1 ? 'chat' : 'chats'}`

// ── Words of the whole list ─────────────────────────────────────────

export function footWords(view: ThreadView, week: WeekNumbers | null, shown: number, total: number): string {
  if (view === 'answer' && week) return week.answered === 0 ? 'No answers in the last 7 days yet' : `Answered this week: ${week.answered}${week.middleMinutes == null ? '' : ` · middle time ${minutesWords(week.middleMinutes)}`}`
  return `${shown} of ${total}`
}

export interface EmptyWords { title: string; words: string; clear: boolean; /** The way to Settings stands under the words. */ connect?: boolean }
/**
 * An empty list says why it is empty. Never "all answered" when the read failed: the page draws the error then. `unread` = no
 * channel was ever read: nobody knows whether a buyer wrote.
 */
export function emptyWords(view: ThreadView, filtered: boolean, counts: ThreadCounts | null, unread = false): EmptyWords {
  if (filtered) return { title: 'Nothing here', words: 'No chat matches. Clear the search or pick another view.', clear: true }
  if (unread && counts?.all === 0 && (view === 'answer' || view === 'all')) return { title: 'No channel is read yet', words: 'Nexus does not know whether a buyer wrote. Connect a channel in Settings: then its messages come in here.', clear: false, connect: true }
  switch (view) {
    case 'answer': return { title: 'All answered', words: counts && counts.all === 0 ? 'No buyer wrote yet. New messages come in by themselves.' : 'Nobody waits for you. New messages come in by themselves.', clear: false }
    case 'waiting': return { title: 'Nobody to wait for', words: 'A chat stands here after your answer, until the buyer writes again.', clear: false }
    case 'drafts': return { title: 'No drafts', words: 'Automatic messages and texts you did not send yet wait here for your yes.', clear: false }
    case 'done': return { title: 'Nothing done yet', words: 'A chat you close stands here. It opens again by itself when the buyer writes.', clear: false }
    case 'notices': return { title: 'Nothing here', words: 'Mails from the channels themselves and mails Nexus does not trust stand here.', clear: false }
    case 'deleted': return { title: 'Nothing deleted', words: 'A deleted chat stays here until somebody deletes it for good.', clear: false }
    default: return { title: 'No chats yet', words: 'New messages of every channel come in here by themselves.', clear: false }
  }
}

// ── The channel filter and the health line ──────────────────────────

export interface PlaceOption { value: string; label: string; group?: string }
const SOURCE_CHANNEL: Record<string, string | null> = { AMAZON_MAIL: 'AMAZON', ETSY_MAIL: 'ETSY', SHOP_MAIL: 'SHOPIFY', EBAY_API: 'EBAY', INSTAGRAM_API: 'INSTAGRAM', MESSENGER_API: 'MESSENGER' }
/** "Amazon", then "Amazon IT" …: only what the server can filter by (a market is known on Amazon's rows). */
export function placeOptions(sources: readonly SourceView[], rows: readonly ThreadRow[]): PlaceOption[] {
  const channels = new Set<string>()
  const markets = new Set<string>()
  for (const source of sources) {
    const channel = SOURCE_CHANNEL[source.kind]
    if (!channel) continue
    channels.add(channel)
    if (channel === 'AMAZON') source.markets.forEach((market) => markets.add(market))
  }
  for (const row of rows) { channels.add(row.channel); if (row.channel === 'AMAZON' && row.marketplace) markets.add(row.marketplace) }
  return [...channels].sort((a, b) => channelName(a).localeCompare(channelName(b))).flatMap((channel) => [
    { value: channel, label: channelName(channel) },
    ...(channel === 'AMAZON' && markets.size > 1 ? [...markets].sort().map((market) => ({ value: `AMAZON:${market}`, label: `Amazon ${market}` })) : []),
  ])
}

const RANK: Record<string, number> = { danger: 0, warning: 1, info: 2, neutral: 2, success: 3, locked: 4 }
/** The channel that needs a look first; null when every one is fine. Phone: one line on top of the list. */
export function worstChannel(band: readonly HealthView[]): HealthView | null {
  const worst = [...band].sort((a, b) => (RANK[a.tone] ?? 2) - (RANK[b.tone] ?? 2))[0]
  return worst && (worst.tone === 'danger' || worst.tone === 'warning') ? worst : null
}
/** In the band a line stands after "Amazon:", so it starts small. */
export const bandWords = (words: string): string => words.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase())
