/**
 * Messages — until when a buyer waits for an answer, by the channel's own rule. Pure.
 *
 *   Amazon    24 hours from the first message nobody answered, weekends too: it counts for the shop's score.
 *   Etsy      24 hours for the FIRST message of a chat only (Star Seller); later ones have our own goal.
 *   Instagram, Messenger   a wall, not a score: 24 hours from the buyer's last message every answer may go. Then, until 7 days,
 *             only one that a person writes by hand (Meta calls it "human agent"). Then none.
 *   eBay, Shopify, WhatsApp and the others   no rule for us: our own goal (Messages › Settings, 24 hours when nobody set one).
 *
 * Our own goal may be shorter than a channel's rule, never longer: "Amazon 20 h" ends the clock at 20 hours. For Instagram
 * and Messenger a shorter goal is shown as a goal, never as a closed window: the channel still lets us answer until 24 hours.
 *
 * Red is kept for what counts: a score clock with less than `redBeforeHours` left. A goal or a closing window turns amber.
 */
import type { ClockKind, Tone } from './messages.js'

const HOUR = 3_600_000
export const DEFAULT_GOAL_HOURS = 24
export const DEFAULT_RED_BEFORE_HOURS = 4

export interface ClockInput {
  channel: string
  /** The first message of the buyer nobody answered yet; null = nobody waits. */
  answerSince: Date | null
  firstInAt: Date | null
  lastInAt: Date | null
  /** Own goals in hours per channel (MessageSettings.goals). */
  goals?: Partial<Record<string, number>> | null
  redBeforeHours?: number | null
  now: Date
}
export interface Clock { answerBy: Date; kind: ClockKind; tone: Tone; words: string }

/** "3 h", "50 min", "2 days". */
export function durationWords(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 60) return `${Math.max(1, minutes)} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.floor(hours / 24)} days`
}

/** When the clock ends and which kind it is: what thread-store.ts writes on the row. */
export function deadlineOf(input: Omit<ClockInput, 'now' | 'redBeforeHours'>): { answerBy: Date; kind: ClockKind } | null {
  const since = input.answerSince
  if (!since) return null
  const after = (from: Date, hours: number, kind: ClockKind) => ({ answerBy: new Date(from.getTime() + hours * HOUR), kind })
  const set = Number(input.goals?.[input.channel])
  const goal = Number.isFinite(set) && set > 0 ? set : null
  switch (input.channel) {
    case 'AMAZON': return after(since, Math.min(24, goal ?? 24), 'SCORE')
    case 'INSTAGRAM':
    case 'MESSENGER': {
      const window = after(input.lastInAt ?? since, 24, 'WINDOW')
      const own = goal === null ? null : after(since, goal, 'GOAL')
      return own && own.answerBy < window.answerBy ? own : window
    }
    case 'ETSY': if (input.firstInAt && since.getTime() <= input.firstInAt.getTime()) return after(since, Math.min(24, goal ?? 24), 'SCORE')
  }
  return after(since, goal ?? DEFAULT_GOAL_HOURS, 'GOAL')
}

/** Meta takes an answer that a person wrote by hand until 7 days after the buyer's last message: 6 days more than the free window. */
export const BY_HAND_MORE_HOURS = 6 * 24

/** The words and the colour of a deadline now. */
export function clockWords(deadline: { answerBy: Date; kind: ClockKind }, now: Date, redBeforeHours: number | null = DEFAULT_RED_BEFORE_HOURS): Clock {
  const left = deadline.answerBy.getTime() - now.getTime()
  const red = (redBeforeHours && redBeforeHours > 0 ? redBeforeHours : DEFAULT_RED_BEFORE_HOURS) * HOUR
  const near = left <= red * 2
  if (deadline.kind === 'WINDOW') {
    const byHand = left + BY_HAND_MORE_HOURS * HOUR
    if (left <= 0 && byHand > 0) return { ...deadline, tone: 'warning', words: `Only by hand, ${durationWords(byHand)} left` }
    return { ...deadline, tone: left > 0 && near ? 'warning' : 'neutral', words: left > 0 ? `Window closes in ${durationWords(left)}` : 'Window closed' }
  }
  const words = left > 0 ? `${durationWords(left)} left` : `Late by ${durationWords(-left)}`
  const tone: Tone = deadline.kind === 'SCORE' && left <= red ? 'danger' : near ? 'warning' : 'neutral'
  return { ...deadline, tone, words }
}

/** The clock of a chat, or null when nobody waits. */
export function clockOf(input: ClockInput): Clock | null {
  const deadline = deadlineOf(input)
  return deadline && clockWords(deadline, input.now, input.redBeforeHours ?? DEFAULT_RED_BEFORE_HOURS)
}
