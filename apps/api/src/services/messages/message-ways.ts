/**
 * Messages — "Answers from Nexus go out": may a message leave on this way NOW, for this business? One switch per channel, on the page
 * Messages › Settings, born Off (MessageSettings.ways). Every door that writes to a buyer asks here, at the press and once more
 * right before the wire; nothing is remembered between two questions.
 *
 *   a line on the server that says 0   stops the way, whatever the page says: NEXUS_MESSAGES_SENDING, NEXUS_ENABLE_MESSAGES, or the old line of
 *                                      the channel. A mail also needs a mail service (services/email/transport.ts).
 *   a word of a person on the page     Off or On. It wins over the lines below. On counts from that moment: what was queued before it
 *                                      never leaves by itself (send.service.ts, `deliver`).
 *   no word at all                     as before 29 December 2026: open only when the server names the route in NEXUS_MESSAGES_LIVE_ROUTES, the old
 *                                      line of the channel says "true" and NEXUS_ENABLE_MESSAGES is on. Else shut.
 *
 * A message of Claude (after a person's yes, or without one where "Claude's changes need no approval" is on) has its own door (services/comms): `claudeMayWrite`.
 */
import type { Prisma } from '@prisma/client'
import { MESSAGE_WAYS, type MessageRoute, type MessageWay } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { envEnabled, flagValueEnabled } from '../../utils/env-flag.js'
import { keyLooksReal } from '../email/mail-service.js'
import { mailsLeave } from '../email/transport.js'

/** The line each route had before the page had switches; null = it never had one: only the page opens it. */
export const OLD_SWITCH: Record<MessageRoute, string | null> = {
  AMAZON: 'NEXUS_ENABLE_AMAZON_MESSAGING', EBAY: 'NEXUS_ENABLE_EBAY_MESSAGING', EMAIL: 'NEXUS_ENABLE_OUTBOUND_EMAILS', AMAZON_MAIL: 'NEXUS_ENABLE_OUTBOUND_EMAILS',
  ETSY: null, INSTAGRAM: null, MESSENGER: null, WHATSAPP: null,
}
const WAY_OF: Record<MessageRoute, MessageWay | null> = { AMAZON: 'AMAZON', AMAZON_MAIL: 'AMAZON', EBAY: 'EBAY', EMAIL: 'EMAIL', INSTAGRAM: 'INSTAGRAM', MESSENGER: 'MESSENGER', ETSY: null, WHATSAPP: null }
/** The switch a route hangs on; null = nobody sends there from Nexus. */
export const wayOf = (route: MessageRoute): MessageWay | null => WAY_OF[route]
export const routesOf = (way: MessageWay): MessageRoute[] => (Object.keys(WAY_OF) as MessageRoute[]).filter((route) => WAY_OF[route] === way)
/** The route that stands for the way when one is asked about as a whole. Amazon: its own message, which needs no mail. */
export const FIRST_ROUTE: Record<MessageWay, MessageRoute> = { AMAZON: 'AMAZON', EBAY: 'EBAY', EMAIL: 'EMAIL', INSTAGRAM: 'INSTAGRAM', MESSENGER: 'MESSENGER' }
const BY_MAIL: readonly MessageRoute[] = ['EMAIL', 'AMAZON_MAIL']

/** The routes named in NEXUS_MESSAGES_LIVE_ROUTES. An unknown name opens nothing. */
export function liveRoutes(): Set<string> {
  return new Set((process.env.NEXUS_MESSAGES_LIVE_ROUTES ?? '').split(',').map((name) => name.trim().toUpperCase()).filter(Boolean))
}
/** Does somebody say NO in this line? An empty or missing line says nothing. */
export const saysNo = (name: string): boolean => { const value = process.env[name]?.trim(); return !!value && !flagValueEnabled(value, true) }

export const SERVER_STOPS = 'The server of Nexus stops it. Ask the person who runs the server.'
export const NO_MAIL_YET = 'No mail can leave yet. Set up the mail first (Settings › Mail).'
/** Why the server stops this way, whatever the page says; null = it does not. */
export function serverStops(way: MessageWay): string | null {
  const old = OLD_SWITCH[FIRST_ROUTE[way]]
  // The old line of the mails belongs to the mail service: `mailsLeave` reads it, also for a business with its own key.
  return saysNo('NEXUS_MESSAGES_SENDING') || saysNo('NEXUS_ENABLE_MESSAGES') || (old && way !== 'EMAIL' && saysNo(old)) ? SERVER_STOPS : null
}

/**
 * Did the server's line from before the page had switches open this route? A mail also needed the server's own key. A mail service that an owner
 * set up since (Settings › Mail) opens nothing here by itself: that page promises that no mail goes to a buyer because of it.
 */
const oldLineOpens = (route: MessageRoute): boolean => {
  const old = OLD_SWITCH[route]
  return !!old && process.env[old] === 'true' && (!BY_MAIL.includes(route) || keyLooksReal())
}

/** What a person said on the page about one way. */
export interface WayWord { on: boolean; at: string; by: string | null }
export interface Switches { words: Partial<Record<MessageWay, WayWord>>; /** Can a mail leave for this business? */ mails: boolean }
export interface RouteState {
  open: boolean
  /** Who opened it: a person on the page, or the lines on the server. */
  by: 'PERSON' | 'SERVER' | null
  /** Opened on the page at this moment: only what was queued after it goes. */
  since: Date | null
  /** Why it is shut although a person said On, or could not be opened now; null = the switch alone decides. */
  stopped: string | null
}

/** The words on the page, read with care: what is not understood is no word, and no word is Off. */
export function wordsOf(value: unknown): Switches['words'] {
  const record = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
  return Object.fromEntries(MESSAGE_WAYS.flatMap((way) => {
    const word = record[way] as Partial<WayWord> | null | undefined
    const known = !!word && typeof word === 'object' && typeof word.on === 'boolean' && typeof word.at === 'string' && !Number.isNaN(Date.parse(word.at))
    return known ? [[way, { on: word.on!, at: word.at!, by: typeof word.by === 'string' ? word.by : null }]] : []
  }))
}

/** PURE but for the lines of the server: may a message leave on this route? */
export function routeState(route: MessageRoute, switches: Switches): RouteState {
  const shut = (stopped: string | null): RouteState => ({ open: false, by: null, since: null, stopped })
  const way = WAY_OF[route]
  if (!way) return shut(null)
  const stopped = serverStops(way) ?? (BY_MAIL.includes(route) && !switches.mails ? NO_MAIL_YET : null)
  if (stopped) return shut(stopped)
  const word = switches.words[way]
  if (word) return word.on ? { open: true, by: 'PERSON', since: new Date(word.at), stopped: null } : shut(null)
  const asBefore = oldLineOpens(route) && liveRoutes().has(route) && envEnabled('NEXUS_ENABLE_MESSAGES')
  return asBefore ? { open: true, by: 'SERVER', since: null, stopped: null } : shut(null)
}

/** The switches of the business in context, read now. */
export async function readSwitches(): Promise<Switches> {
  const [row, mails] = await Promise.all([prisma.messageSettings.findFirst({ select: { ways: true } }), mailsLeave()])
  return { words: wordsOf(row?.ways), mails }
}
/** The same inside a transaction. `mails` was asked before it: the mail service reads the database too, and a second connection must not wait for this one. */
export const readSwitchesIn = async (tx: Prisma.TransactionClient, mails: boolean): Promise<Switches> => ({ words: wordsOf((await tx.messageSettings.findFirst({ select: { ways: true } }))?.ways), mails })
export const readRouteState = async (route: MessageRoute): Promise<RouteState> => routeState(route, await readSwitches())
/** Does this route reach a buyer now? */
export const routeIsLive = async (route: MessageRoute): Promise<boolean> => (await readRouteState(route)).open

/** Did a person (Off on the page) or the server (NEXUS_MESSAGES_SENDING=0) stop this way? Asked by a door that knows itself whether a mail can leave. */
export const isStopped = (way: MessageWay, switches: Switches): boolean => saysNo('NEXUS_MESSAGES_SENDING') || switches.words[way]?.on === false
/**
 * May a message of Claude leave on this way? A word on the page decides; without one it is as before: the old line of the channel alone opened
 * that door, for a mail with the server's own key. The server's 0 stops it too. Whether the message needs a person's yes is decided
 * before (agents/claude-trust.service.ts), never here.
 */
export async function claudeMayWrite(way: 'AMAZON' | 'EBAY' | 'EMAIL', switches?: Switches): Promise<boolean> {
  const now = switches ?? await readSwitches()
  // It needs no worker of Messages, so NEXUS_ENABLE_MESSAGES does not count here.
  if (saysNo('NEXUS_MESSAGES_SENDING') || (way === 'EMAIL' ? !now.mails : saysNo(OLD_SWITCH[way]!))) return false
  const word = now.words[way]
  return word ? word.on : oldLineOpens(way)
}
