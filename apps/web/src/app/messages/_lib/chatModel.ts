/**
 * Messages — the open chat: names, the lines between days, which message comes where, and what the page may still do with a
 * message. Pure.
 */
import { BY_HAND_MORE_HOURS } from '@nexus/shared/message-clock'
import { NAME_DELETED, type MessageView, type ThreadDetail, type ThreadHead } from '@nexus/shared/messages'
import { dayLine } from './timeWords'

const NO_NAME: readonly string[] = ['Buyer', 'Amazon customer', NAME_DELETED]
/** "Marco" of "Marco F."; a shop name like "curva_veloce" stays whole; null = Nexus knows no name. */
export function firstName(buyer: string): string | null {
  const name = buyer.trim()
  if (!name || NO_NAME.includes(name)) return null
  const first = /^(\p{Lu}[\p{L}'’-]+)(?:\s|$)/u.exec(name)
  return first ? first[1] : null
}
/** How a sentence names the buyer: "Goes to Marco", "Goes to curva_veloce", "Goes to the buyer". */
export function calledAs(buyer: string): string {
  const first = firstName(buyer)
  if (first) return first
  return !buyer.trim() || NO_NAME.includes(buyer.trim()) ? 'the buyer' : buyer
}
/** The same at the start of a sentence: "The buyer"; a shop name keeps its own small letters. */
export const calledFirst = (buyer: string): string => { const name = calledAs(buyer); return name === 'the buyer' ? 'The buyer' : name }

export interface DayGroup { key: string; words: string; messages: MessageView[] }
/** The messages under their day. */
export function byDay(messages: readonly MessageView[], now: Date): DayGroup[] {
  const groups: DayGroup[] = []
  for (const message of messages) {
    const words = dayLine(message.at, now)
    const last = groups[groups.length - 1]
    if (last?.words === words) last.messages.push(message)
    else groups.push({ key: `${words}:${message.id}`, words, messages: [message] })
  }
  return groups
}

/** Earlier messages before the ones on the page; a message that is there already stays once, in its newest form. */
export function joinMessages(earlier: readonly MessageView[], shown: readonly MessageView[]): MessageView[] {
  const known = new Set(shown.map((message) => message.id))
  return [...earlier.filter((message) => !known.has(message.id)), ...shown]
}
/** A fresh read of an open chat: what stood before its first message stays on the screen. */
export function refreshed(before: ThreadDetail | null, next: ThreadDetail): ThreadDetail {
  if (!before || before.thread.id !== next.thread.id || next.messages.length === 0) return next
  const first = before.messages.findIndex((message) => message.id === next.messages[0].id)
  if (first <= 0) return next
  const kept = before.messages.slice(0, first)
  const words = before.copy.messages.filter((message) => kept.some((m) => m.id === message.id))
  return { ...next, messages: [...kept, ...next.messages], thread: { ...next.thread, hasEarlier: before.thread.hasEarlier }, copy: { ...next.copy, messages: [...words, ...next.copy.messages.filter((m) => !words.some((w) => w.id === m.id))] } }
}

/** The message that leaves in these seconds, if one does. */
export const leaving = (messages: readonly MessageView[]): MessageView | null => messages.find((message) => message.status === 'QUEUED' && message.undoUntil) ?? null

/** What a person reads about the chat above its messages; the most important one only. */
export interface ChatNotice { tone: 'info' | 'warning' | 'danger'; title: string; words: string; action: 'wake' | 'restore' | null }
export function chatNotice(detail: Pick<ThreadDetail, 'thread' | 'composer'>, now: Date, until: (iso: string) => string): ChatNotice | null {
  const { thread, composer } = detail
  if (thread.deleted) return { tone: 'warning', title: 'This chat is deleted.', words: 'It stays in All › Deleted until somebody deletes it for good.', action: 'restore' }
  if (thread.kind === 'SPAM') return { tone: 'danger', title: 'Nexus does not trust this mail.', words: 'It looks like the channel, but it does not come from there. Open no link of it.', action: null }
  if (thread.kind === 'SYSTEM') return { tone: 'info', title: 'This comes from the channel itself, not from a buyer.', words: 'Nobody waits for an answer.', action: null }
  if (thread.purgedAt) return { tone: 'info', title: composer.heldCode === 'PURGED' ? 'Name and address of this buyer are deleted.' : 'The name of this buyer is deleted.', words: thread.channel === 'AMAZON' ? `Amazon asks for that 30 days after the delivery. The words of the chat stay.${composer.heldCode ? '' : ' You can still answer: Amazon brings it to the buyer.'}` : 'The time you keep names is over (Messages › Settings), or this buyer asked for it. The words of the chat stay.', action: null }
  if (thread.snoozedUntil && new Date(thread.snoozedUntil) > now) return { tone: 'info', title: `Snoozed: this chat comes back ${until(thread.snoozedUntil)}.`, words: 'When the buyer writes, it comes back at once.', action: 'wake' }
  if (composer.draft?.by === 'RULE') return { tone: 'info', title: 'This automatic message waits for your yes.', words: composer.held ? 'Change it below, or copy it. The reason why it cannot go out stands below.' : 'Change it below, or press Send.', action: null }
  if (composer.route === 'ETSY') return { tone: 'warning', title: 'Etsy lets nobody answer from outside.', words: 'Write here, then press “Copy and open Etsy” and paste it there.', action: null }
  if (composer.route === 'WHATSAPP') return { tone: 'info', title: 'Nexus cannot send into WhatsApp yet.', words: 'Write here, then press “Copy and open WhatsApp” and paste it there.', action: null }
  // After 7 days the write box says why nobody can answer: not a second time here.
  if (thread.clock?.kind === 'WINDOW' && thread.state === 'TO_ANSWER' && composer.heldCode !== 'WINDOW_OVER') {
    const ends = Date.parse(thread.clock.answerBy)
    if (now.getTime() < ends) return { tone: 'warning', title: `The ${composer.route === 'MESSENGER' ? 'Messenger' : 'Instagram'} window closes ${until(thread.clock.answerBy)}.`, words: 'After that you can answer only by hand, for 6 days more, and only when Meta has checked your app for it.', action: null }
    return { tone: 'warning', title: `Only by hand now, until ${until(new Date(ends + BY_HAND_MORE_HOURS * 3_600_000).toISOString())}.`, words: 'Their last message is more than 24 hours old. Meta takes only your own words about their question, no offers, and only when it has checked your app for it.', action: null }
  }
  return null
}

/** "Italian", "Language not known". */
export const languageLine = (thread: Pick<ThreadHead, 'languageName'>): string => (thread.languageName === 'Not known' ? 'Language not known' : thread.languageName)
