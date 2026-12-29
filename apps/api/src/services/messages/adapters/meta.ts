/**
 * Messages › Instagram, Messenger — an answer into the chat at Meta, as the Facebook Page (or the Instagram account linked to it) that this
 * business chose. The words are built and checked by the ads team's own draft (marketing/meta-ads/change-messaging.ts) and leave through
 * their write client and the channel gateway: only to a person who wrote first, only from the chosen Page, never a second time by itself.
 *
 *   inside 24 hours   an ordinary answer
 *   until 7 days      only when a person pressed Send, with Meta's tag "human agent"; never an automatic message. Meta takes the tag only
 *                     when it has checked the app for it, and says so in no other way than by refusing. Then it is "Not sent": Nexus never
 *                     tries another kind of message in its place.
 *
 * Meta's number of the message is kept as `providerRef`: the next read finds it and gives it its place in the chat (sources/meta-read.ts).
 * WhatsApp has no way out: the channel gateway holds no message to a WhatsApp number yet, so the page copies the text.
 */
import type { MessageRoute } from '@nexus/shared/messages'
import { conversationMessageDraft, messageIdOf } from '../../marketing/meta-ads/change-messaging.js'
import type { PersonState } from '../../marketing/meta-ads/live-messaging-change.js'
import { metaSendChange, MetaWriteError } from '../../marketing/meta-ads/write-client.js'
import { FREE_MS, META_NAME, META_SETTINGS, metaWindow, type MetaPlatform } from '../meta-window.js'
import { metaChatAccounts } from '../sources/meta-accounts.js'
import type { SendResult } from '../send-outcome.js'
import { failed, unsure, type ChannelAdapter, type OutgoingMessage } from './types.js'

const cut = (words: string) => (words.length > 300 ? `${words.slice(0, 299).trimEnd()}…` : words)
/** Meta's codes that mean "you may not": a right, a role, or a window (error 10, 200 to 299, and Instagram's own window code). */
const MAY_NOT = /^(?:10|2\d\d)(?:\/|$)/
const NOT_THERE = /^(?:551|1545041|230)(?:\/|$)/

/** Why it did not go, in words a person can use; Meta's own words stand in them. */
function refusedBy(error: MetaWriteError, platform: MetaPlatform, byHand: boolean): SendResult {
  const { failure, outcome } = error
  const name = META_NAME[platform]
  const said = failure.words ? ` Meta says: “${cut(failure.words)}”` : ''
  if (outcome === 'unknown') return unsure('Meta gave no clear answer.')
  if (outcome === 'not_sent') {
    if (failure.authLost) return failed('NOT_CONNECTED', `The sign-in at Meta ended. Put a new key in ${META_SETTINGS}.`)
    if (failure.code === 'PUBLISH_GATED') return failed('SERVER_STOPS', 'Meta is switched off on this server (NEXUS_META_ADS_WRITES).')
    if (failure.throttled) return failed('WAIT', 'Meta asked Nexus to wait. Send it again in a few minutes.')
    return failed('NOT_CALLED', cut(failure.sentence))
  }
  const code = failure.code ?? ''
  if (NOT_THERE.test(code)) return failed('REFUSED', `This person cannot be reached: they may have blocked you or closed their account.${said}`)
  if (failure.throttled) return failed('WAIT', `Meta asked Nexus to wait. Send it again in a few minutes.${said}`)
  if (byHand && MAY_NOT.test(code)) return failed('HUMAN_AGENT', `Meta did not take an answer after 24 hours. It takes one only when it has checked your app for “Human Agent” (Meta for Developers › your app › App Review). Answer in ${name} itself.${said}`)
  if (MAY_NOT.test(code)) return failed('APP_REVIEW', `Meta did not let this answer through. Until Meta has checked your app, it brings answers only to people who have a role in the app (Meta for Developers › your app › App Review). Answer in ${name} itself.${said}`)
  return failed('REFUSED', cut(failure.words ?? failure.sentence))
}

async function send(platform: MetaPlatform, message: OutgoingMessage): Promise<SendResult> {
  const now = Date.now()
  if (!message.to || !message.connectionId || !message.externalThreadId || !message.lastInAt) return failed('NO_ADDRESS', `Nexus does not know who this is at Meta. Answer in ${META_NAME[platform]}.`)
  const window = metaWindow(message.lastInAt, new Date(now))
  if (window === 'over' || window === 'never') return failed('WINDOW_OVER', 'The buyer’s last message is more than 7 days old. Meta takes no answer any more.')
  if (window === 'by-hand' && !message.byPerson) return failed('WINDOW_OVER', 'More than 24 hours after the buyer’s last message Meta takes only an answer that a person sends.')
  // Nothing was called yet: a fault here means "not sent", never "nobody knows".
  const accounts = await metaChatAccounts().catch(() => null)
  if (!accounts) return failed('NOT_CALLED', 'Nexus could not read its own settings. Nothing left. Send it again.')
  const account = accounts.find((a) => a.platform === platform && a.connectionId === message.connectionId)
  if (!account?.pageId) return failed('NOT_CONNECTED', `The ${META_NAME[platform]} account of this chat is not chosen any more. Choose it in ${META_SETTINGS}.`)
  const person: PersonState = {
    personId: message.to, platform: platform === 'INSTAGRAM' ? 'instagram' : 'messenger', pageId: account.pageId, instagramId: platform === 'INSTAGRAM' ? account.ownId : null, conversationId: message.externalThreadId,
    lastMessageFromPerson: message.lastInAt.toISOString(), standardWindowEndsAt: new Date(message.lastInAt.getTime() + FREE_MS).toISOString(), messageIds: [],
  }
  const draft = conversationMessageDraft(person, { mode: window === 'free' ? 'response' : 'human-agent', words: { text: message.body } }, now)
  if ('refusal' in draft) return failed('NOT_CALLED', cut(draft.refusal))
  const [request] = draft.requests
  try {
    const done = await metaSendChange({ connectionId: message.connectionId, adAccountId: '' }, { objectId: request.objectId, kind: request.objectKind!, params: request.params, operation: request.operation!, edge: request.edge, skipReadBack: true })
    return { outcome: 'SENT', providerRef: messageIdOf(done) }
  } catch (error) {
    if (error instanceof MetaWriteError) return refusedBy(error, platform, window === 'by-hand')
    throw error
  }
}

const adapter = (route: MetaPlatform): ChannelAdapter => ({ route, send: (message) => send(route, message) })
export const metaAdapters: Partial<Record<MessageRoute, ChannelAdapter>> = { INSTAGRAM: adapter('INSTAGRAM'), MESSENGER: adapter('MESSENGER') }
