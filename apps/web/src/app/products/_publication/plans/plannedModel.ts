/**
 * Publish on a day — the shapes of `/api/publish-plans` and every word and rule of its windows that needs no screen. PURE.
 *
 * The day and the hour are on the clock of the business, never on the clock of this computer: the picker offers them from `today` and
 * `timeZone` of the server's answer, and sends them as they were chosen. The server makes the moment of it.
 */
import type { Tone } from '@/design-system/primitives/tone'

export type PlanStatus = 'WAITING' | 'CHECKING' | 'SENT' | 'ASKED' | 'TAKEN_BACK'
/** One plan: one product (`services/publish-plan/plans.service.ts`, PlanView). */
export interface PlannedPublish {
  id: string; version: number; familyId: string; sku: string; name: string | null; groupId: string | null
  places: string[]; summary: string
  day: string; time: string; when: string; goesAt: string
  status: PlanStatus; person: string | null
  why: string[]; askKind: string | null; triesAgainAt: string | null
  canMove: boolean; here: boolean
  sentAt: string | null; batchId: string | null; result: 'OK' | 'PART' | 'NOT' | 'UNSURE' | null; resultWords: string | null
  /** Planned in the old list wizard, whose page is closed: it can be taken back, not moved. */
  old?: true
}
export interface PlansAnswer { on: boolean; timeZone: string; today: string; lastDay: string; plans: PlannedPublish[]; more: number }
export interface PlannedAnswer { plans: PlannedPublish[]; left: Array<{ sku: string; reason: string }> }
export interface ChangedAnswer { done: PlannedPublish[]; left: Array<{ id: string; sku: string | null; reason: string }> }

/** "Now", or the day and the hour a person chose. */
export interface WhenChoice { on: boolean; day: string; time: string }
export const NOW: WhenChoice = { on: false, day: '', time: '' }

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
const pad = (n: number) => String(n).padStart(2, '0')
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** What the clock of the business shows now: its day and its minutes since midnight. */
export function shopClock(timeZone: string, now: Date): { day: string; minutes: number } {
  const part: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(now)) part[p.type] = p.value
  return { day: `${part.year}-${part.month}-${part.day}`, minutes: Number(part.hour) * 60 + Number(part.minute) }
}
/** Every half hour of the day; of today only those that are at least 5 minutes away. */
export function hoursOf(day: string, clock: { day: string; minutes: number }): string[] {
  return Array.from({ length: 48 }, (_, i) => i * 30).filter(minutes => day !== clock.day || minutes >= clock.minutes + 5).map(minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`)
}
/** The first offer: tomorrow at 08:00. */
export const firstOffer = (clock: { day: string }): WhenChoice => ({ on: true, day: dayAfter(clock.day), time: '08:00' })
/** Another day keeps the hour when that day has it, else its first one. */
export function onDay(choice: WhenChoice, day: string, clock: { day: string; minutes: number }): WhenChoice {
  const hours = hoursOf(day, clock)
  return { on: true, day, time: hours.includes(choice.time) ? choice.time : hours[0] ?? '' }
}

/** "Italian time"; another clock by its city. */
export const zoneWords = (timeZone: string) => (timeZone === 'Europe/Rome' ? 'Italian time' : `time of ${(timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ')}`)
/** Under the picker: whose clock it is, and a word when this computer has another one. */
export function clockWords(timeZone: string, here = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  const own = zoneWords(timeZone)
  return here === timeZone ? own : `${own[0].toUpperCase()}${own.slice(1)}, not the clock of this computer`
}
const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
/** "Sat 2 Jan, 08:00", as the server says it. */
export function whenWords(day: string, time: string, thisYear = new Date().getUTCFullYear()): string {
  return `${dayFormat.format(new Date(`${day}T00:00:00Z`)).replace(',', '').replace('Sept', 'Sep')}${day.slice(0, 4) === String(thisYear) ? '' : ` ${day.slice(0, 4)}`}, ${time}`
}

/** The publish button when it plans: "Publish 41 changes to 6 markets" → "Plan 41 changes to 6 markets". */
export const planButton = (publish: string) => /^Publish /.test(publish) ? publish.replace(/^Publish /, 'Plan ') : /^Nothing /.test(publish) ? publish : `Plan: ${publish[0].toLowerCase()}${publish.slice(1)}`
export const NO_DELETE = 'A delete is never sent on a day: it cannot be undone, and nobody would be there. Untick it, or publish now.'
export const PLANS_OFF = 'Planned publishing is switched off on this server.'
export const PROMISE = 'Nothing is sent now. At that hour Nexus checks everything again. It sends only when nothing changed. If not, it asks you.'

export interface StateWords { label: string; tone: Tone }
/** The state of a plan in one word, and the tone of its pill. */
export function stateOf(plan: Pick<PlannedPublish, 'status' | 'result' | 'triesAgainAt'>): StateWords {
  if (plan.status === 'WAITING') return plan.triesAgainAt ? { label: 'Trying again', tone: 'warning' } : { label: 'Planned', tone: 'info' }
  if (plan.status === 'CHECKING') return { label: 'Checking now', tone: 'info' }
  if (plan.status === 'ASKED') return { label: 'Not sent', tone: 'danger' }
  if (plan.status === 'TAKEN_BACK') return { label: 'Taken back', tone: 'neutral' }
  return plan.result === 'OK' ? { label: 'Went out', tone: 'success' } : plan.result === 'PART' ? { label: 'Went out in part', tone: 'warning' }
    : plan.result === 'NOT' ? { label: 'Not sent', tone: 'danger' } : plan.result === 'UNSURE' ? { label: 'Look at the channel', tone: 'warning' } : { label: 'Going out', tone: 'info' }
}
/** A person has to do something about it. */
export const needsYou = (plan: Pick<PlannedPublish, 'status' | 'result'>) => plan.status === 'ASKED' || (plan.status === 'SENT' && !!plan.result && plan.result !== 'OK')
export const isOpen = (plan: Pick<PlannedPublish, 'status'>) => plan.status === 'WAITING' || plan.status === 'CHECKING' || plan.status === 'ASKED'

/** What happened, or what will happen, in one sentence. */
export function sentenceOf(plan: Pick<PlannedPublish, 'status' | 'when' | 'result' | 'resultWords' | 'triesAgainAt' | 'canMove' | 'here' | 'old'>): string {
  // Its own words say the rest: such a plan goes out without a look, or not at all.
  if (plan.old && plan.status === 'WAITING') return `Its hour is ${plan.when}.`
  switch (plan.status) {
    case 'WAITING': return plan.triesAgainAt ? 'The channel gave no answer. Nothing was sent. Nexus tries again in a few minutes.' : `It goes out on ${plan.when}, only when nothing changed until then.`
    case 'CHECKING': return 'Its hour has come. Nexus checks everything again before it sends.'
    case 'ASKED': return !plan.here ? 'Nothing was sent. The product is not there any more.'
      : plan.canMove ? 'Nothing was sent. The product is as it was, so you can give the plan another hour.' : 'Nothing was sent. Open the product, look at it again, then publish it or plan it anew.'
    case 'TAKEN_BACK': return 'It was taken back. It does not go out.'
    case 'SENT': return plan.resultWords ?? 'It was handed over at its hour. The channel still has to answer.'
  }
}

/** The list: what needs a person first, then by the hour. */
export const inOrder = <P extends Pick<PlannedPublish, 'status' | 'result' | 'goesAt' | 'sku'>>(plans: readonly P[]): P[] =>
  [...plans].sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || Number(isOpen(b)) - Number(isOpen(a)) || a.goesAt.localeCompare(b.goesAt) || a.sku.localeCompare(b.sku))
/** The line over the list: "3 planned · 1 needs you". */
export function countWords(plans: readonly Pick<PlannedPublish, 'status' | 'result'>[], more = 0): string {
  const ask = plans.filter(needsYou).length, wait = plans.filter(plan => plan.status === 'WAITING' || plan.status === 'CHECKING').length + more, gone = plans.length - ask - (wait - more)
  return [wait ? `${wait.toLocaleString('en')} planned` : null, ask ? `${ask.toLocaleString('en')} ${ask === 1 ? 'needs' : 'need'} you` : null, gone ? `${gone.toLocaleString('en')} went out` : null].filter(Boolean).join(' · ')
}
/** The other plans of the same press that a move or a take-back can take along: the same hour, and still to be changed. */
export const together = (plan: PlannedPublish, plans: readonly PlannedPublish[]): PlannedPublish[] =>
  plan.groupId ? plans.filter(other => other.id !== plan.id && other.groupId === plan.groupId && other.goesAt === plan.goesAt && isOpen(other)) : []

/** What a press on several plans did: "2 plans were moved." and what was left, each with its reason. */
export function changedWords(answer: ChangedAnswer, did: 'moved' | 'taken back'): { title: string; left: string[] } {
  return { title: `${plural(answer.done.length, 'plan')} ${answer.done.length === 1 ? 'was' : 'were'} ${did}.`, left: answer.left.map(one => one.sku ? `${one.sku}: ${one.reason}` : one.reason) }
}
/** After a press in the publish window: "Planned for Sat 2 Jan, 08:00" / "12 products are planned for …". */
export const plannedTitle = (answer: PlannedAnswer) => answer.plans.length === 1 ? `Planned for ${answer.plans[0].when}` : `${plural(answer.plans.length, 'product')} are planned for ${answer.plans[0].when}`

/** Why "On a day" cannot be pressed, or null. */
export function dayHeld(info: { state: 'loading' | 'failed' | 'ready'; on: boolean }): string | null {
  return info.state === 'loading' ? 'The time of the business is being read.' : info.state === 'failed' ? 'The plans could not be read, so nothing can be planned now.' : info.on ? null : PLANS_OFF
}
