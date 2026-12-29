import type { PhoneTells } from '@nexus/factory-domain/production/calls/phone-ring'
import { isOpenCall } from '@nexus/factory-domain/production/calls/rules'
import type { BrowserPush } from '../../lib/push/browser'
import type { AloneCall, PhoneAlarm } from './api'

/** "Ring this phone when somebody needs help", without React: what this phone can do now, and what the step shows. */

export type AlarmStanding =
  /** Nothing to offer: a shared tablet, or it could not be read. */
  | 'none'
  /** The server has no keys for it. */
  | 'notReady'
  | 'on'
  | 'offer'
  /** The phone's settings refuse the notifications of this page. */
  | 'denied'
  | 'home'
  | 'cannot'

export interface PhoneFacts {
  readonly browser: BrowserPush
  /** The browser's word on notifications; null: it has none. */
  readonly permission: 'granted' | 'denied' | 'default' | null
}

export function standingOf(phone: PhoneAlarm | null, facts: PhoneFacts): AlarmStanding {
  if (!phone || !phone.own) return 'none'
  if (!phone.ready) return 'notReady'
  if (facts.browser === 'ios-install') return 'home'
  if (facts.browser !== 'ready') return 'cannot'
  if (facts.permission === 'denied') return 'denied'
  return phone.alarm?.state === 'ON' && facts.permission === 'granted' ? 'on' : 'offer'
}

/**
 * What this phone rings for. HELP: calls for help go to its person, and it rings for those (and for their own call too). OWN: none does, so it rings only when
 * they called for a person hurt and nobody comes (factory-domain calls/caller-ring).
 */
export type RingsFor = 'HELP' | 'OWN'
export const ringsFor = (phone: PhoneAlarm | null): RingsFor => (phone?.own === true && !phone.called ? 'OWN' : 'HELP')

/** What the phone tells the office of itself; null: nothing new (its alarm is on, or its person has not decided). */
export function tellsOf(phone: PhoneAlarm, facts: PhoneFacts): PhoneTells | null {
  const now: PhoneTells | null = facts.browser === 'ios-install' ? 'NEEDS_HOME_SCREEN' : facts.browser !== 'ready' ? 'NOT_SUPPORTED' : facts.permission === 'denied' ? 'BLOCKED' : phone.alarm?.state === 'ON' && facts.permission !== 'granted' ? 'OFF' : null
  if (now !== null) return phone.alarm?.state === now ? null : now
  // It could not before, and now it can: nobody turned it on yet.
  return phone.alarm && ['BLOCKED', 'NEEDS_HOME_SCREEN', 'NOT_SUPPORTED'].includes(phone.alarm.state) ? 'OFF' : null
}

/**
 * Does the step come by itself after a sign-in: what the person can do something about, once a day ("Not now" is an answer for today). A person
 * who turned it off or said "do not ask again" is never asked again: it is their own phone.
 */
export const comesBySelf = (standing: AlarmStanding, askedOn: string | null, today: string, declined = false): boolean => !declined && (standing === 'offer' || standing === 'home' || standing === 'denied') && askedOn !== today

export const ASKED_KEY = 'nexus.floor.alarm.asked'

/**
 * Who answers no call is asked on Home, by a card that stops nobody, and once is once: whatever they do with it, it never comes by itself again on this phone.
 * The tile on Me is there for later. A key of its own: who becomes a first aider next month is asked for that as everybody is.
 */
export const asksOnHome = (rings: RingsFor, standing: AlarmStanding, declined: boolean, asked: boolean): boolean => rings === 'OWN' && !asked && !declined && (standing === 'offer' || standing === 'home')
export const ASKED_OWN_KEY = 'nexus.floor.alarm.askedOwn'
/** A card that was gone sooner than this asked nobody. */
export const ASKED_AFTER_MS = 3_000

/** The step from the first press to "I heard it". */
export type AlarmStep =
  | { readonly kind: 'standing'; readonly failed?: 'failed' | 'offline' }
  | { readonly kind: 'asking' }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'rang' }
  /** It came to the screen, and the person heard nothing. */
  | { readonly kind: 'noSound' }
  /** Nothing came. */
  | { readonly kind: 'silent' }

/** How long a test ring may take before the page says that nothing came. */
export const TEST_WAIT_MS = 15_000

/** Me › the tile's word; null: no tile (a shared tablet). A factory without the keys has it too: a phone that never rings says so. */
export const tileOf = (standing: AlarmStanding): 'on' | 'off' | 'broken' | null => (standing === 'none' ? null : standing === 'on' ? 'on' : standing === 'offer' ? 'off' : 'broken')

/** A touched notice whose "I am coming" is the one big button of the page: a person hurt, and the call is open. Under it the phone's own red button is small. */
export const isTheBigOne = (call: Pick<AloneCall, 'hurt' | 'status'>): boolean => call.hurt && isOpenCall(call.status)
