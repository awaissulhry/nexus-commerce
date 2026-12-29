/**
 * Messages › Instagram, Messenger — when an answer may go into a chat at Meta, and the words when it may not. Pure: the write box asks
 * before the press, the send service at the press and once more before the wire (message-route.ts, `routeRefusal`).
 *
 *   up to 24 hours after the buyer's last message     every answer may go (Meta: RESPONSE inside the "standard messaging window")
 *   24 hours to 7 days                                only one that a person wrote by hand, about what the buyer asked, never an offer
 *                                                     (Meta: the tag HUMAN_AGENT; Meta must have checked the app for it)
 *   later, or the buyer never wrote                   nothing. The buyer must write again.
 *
 * Meta's pages: messenger-platform/send-messages and messenger-platform/policy (read by the ads team on 26 October 2026, see
 * services/gateway/meta-messaging-rules.ts; looked at again through Meta's own search results on 29 December 2026). Nexus cannot see
 * whether an ad opened a longer window: it holds to these times. Whether Meta checked the app stands in no answer of Meta.
 */
import { BY_HAND_MORE_HOURS } from '@nexus/shared/message-clock'
import type { ComposerState, MessageRoute } from '@nexus/shared/messages'

const HOUR = 3_600_000
export const FREE_MS = 24 * HOUR
export const BY_HAND_MS = FREE_MS + BY_HAND_MORE_HOURS * HOUR

export type MetaPlatform = 'INSTAGRAM' | 'MESSENGER'
export const META_NAME: Record<MetaPlatform, string> = { INSTAGRAM: 'Instagram', MESSENGER: 'Messenger' }
/**
 * What the business's key at Meta must carry (Meta calls them permissions). The first one is the right to chats itself: without it Nexus
 * does not even ask. The others Meta names too; when one is missing, Meta's own answer decides.
 */
export const META_CHAT_RIGHTS: Record<MetaPlatform, readonly string[]> = {
  MESSENGER: ['pages_messaging', 'pages_manage_metadata', 'pages_read_engagement'],
  INSTAGRAM: ['instagram_manage_messages', 'instagram_basic', 'pages_manage_metadata', 'pages_read_engagement'],
}
/** The rights that are missing. A key whose rights Meta never told Nexus has none to complain about. */
export const missingRights = (platform: MetaPlatform, granted: readonly string[]): string[] => (granted.length ? META_CHAT_RIGHTS[platform].filter((right) => !granted.includes(right)) : [])
export const mayRead = (platform: MetaPlatform, granted: readonly string[]): boolean => !missingRights(platform, granted).includes(META_CHAT_RIGHTS[platform][0])

/** "free": everything may go · "by-hand": only a person's own words · "over": nothing · "never": the buyer did not write yet. */
export type MetaWindow = 'free' | 'by-hand' | 'over' | 'never'
export function metaWindow(lastInAt: Date | null, now: Date): MetaWindow {
  if (!lastInAt) return 'never'
  const age = now.getTime() - lastInAt.getTime()
  return age < FREE_MS ? 'free' : age < BY_HAND_MS ? 'by-hand' : 'over'
}

type Held = { code: NonNullable<ComposerState['heldCode']>; words: string }
interface MetaRouteInput {
  thread: { replyTo: string | null; externalThreadId: string | null; lastInAt: Date | null }
  connection: { grantedScopes: string[]; authStatus: string } | null
  now?: Date
}
const ENDED = ['needs_reauth', 'revoked', 'disconnected']
export const signInEnded = (authStatus: string): boolean => ENDED.includes(authStatus)
export const META_SETTINGS = 'Settings › Channels › Meta'

/** Why nothing can go into this chat now; null = Meta's windows and rights allow it, as far as Nexus can see. */
export function metaRefusal(route: MessageRoute, input: MetaRouteInput): Held | null {
  if (route !== 'INSTAGRAM' && route !== 'MESSENGER') return null
  const name = META_NAME[route]
  const { thread, connection } = input
  if (!connection) return { code: 'NOT_CONNECTED', words: `No Meta account is linked to this chat. Connect Meta in ${META_SETTINGS}.` }
  if (signInEnded(connection.authStatus)) return { code: 'NOT_CONNECTED', words: `The sign-in at Meta ended. Put a new key in ${META_SETTINGS}.` }
  const right = META_CHAT_RIGHTS[route][0]
  if (!mayRead(route, connection.grantedScopes)) return { code: 'NOT_CONNECTED', words: `Meta did not give Nexus the right to ${name} chats yet (“${right}”). Messages › Settings says what to do.` }
  if (!thread.replyTo || !thread.externalThreadId) return { code: 'NO_ADDRESS', words: `Nexus does not know who this is at Meta. Answer in ${name}.` }
  switch (metaWindow(thread.lastInAt, input.now ?? new Date())) {
    case 'never': return { code: 'CHANNEL_FORBIDS', words: `Meta lets a shop only answer in ${name}. You can write when the buyer writes first.` }
    case 'over': return { code: 'WINDOW_OVER', words: 'The buyer’s last message is more than 7 days old. Meta takes no answer any more. When the buyer writes again, you can answer.' }
    default: return null
  }
}

/** The line under the write box while only a person's own words may go; null = the usual line. */
export function metaRule(route: MessageRoute, lastInAt: Date | null, now: Date): string | null {
  if (route !== 'INSTAGRAM' && route !== 'MESSENGER') return null
  return metaWindow(lastInAt, now) === 'by-hand' ? 'more than 24 h: only your own words about their question, no offers' : null
}
