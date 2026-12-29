/**
 * Messages — is each account alive, what does it read and send, and what is still to do? Pure: source-read.ts brings the
 * facts, the band of every Messages page and the Settings page show the answer.
 *
 * The words always say WHEN the last message came, never "all right" alone: a mail forward that stops is silent, and
 * silence is the thing to see. Facts go before switches: what was read says more than what should be read.
 *
 *   red    an answer was refused and none went out since · the sign-in ended · eBay could not be read twice in a row · mails
 *          that Nexus could not read
 *   amber  silent for longer than this account normally is · a right is missing · mails that wait · some accounts of a
 *          channel are not live
 *   lock   Etsy: nobody may answer from outside
 *
 * Instagram and Messenger are read like eBay. What Meta tells to no program, whether it has checked the app for chats of real buyers, is said
 * as a step to try out, until enough different people wrote. WhatsApp has no reading: Meta tells us each message, so only the last one
 * proves that it works, and nobody can answer there from Nexus.
 */
import { channelName, type HealthView, type SourceKind, type SourceView, type Tone } from '@nexus/shared/messages'
import { durationWords } from '@nexus/shared/message-clock'
import { META_CHAT_RIGHTS, META_NAME, META_SETTINGS } from './meta-window.js'
import { placeOf } from './thread-rules.js'

export interface HealthSource {
  id: string
  kind: SourceKind
  label: string
  isOn: boolean
  lastInAt: Date | null
  lastReadAt: Date | null
  lastReadError: string | null
  lastFailureAt: Date | null
  silentAfterHours: number
  connectionStatus: string | null
  /** eBay: did the seller give Nexus the right to messages? Undefined = not asked. */
  hasRight?: boolean
  /** Is the reading of this kind switched on at the server? Undefined = not asked. */
  readOn?: boolean
  /** Mails of this account that came in and wait, and mails Nexus gave up on. */
  waiting?: number
  lost?: number
  /** The account is connected, but nobody set up its reading address yet. */
  notSetUp?: boolean
}
export const SOURCE_CHANNEL: Record<SourceKind, string> = { AMAZON_MAIL: 'AMAZON', ETSY_MAIL: 'ETSY', SHOP_MAIL: 'SHOPIFY', EBAY_API: 'EBAY', INSTAGRAM_API: 'INSTAGRAM', MESSENGER_API: 'MESSENGER', WHATSAPP_API: 'WHATSAPP' }
export const isMailSource = (kind: SourceKind) => kind.endsWith('_MAIL')
export const metaOf = (kind: SourceKind): 'INSTAGRAM' | 'MESSENGER' | null => (kind === 'INSTAGRAM_API' ? 'INSTAGRAM' : kind === 'MESSENGER_API' ? 'MESSENGER' : null)
export const SIGN_IN_ENDED = ['needs_reauth', 'revoked', 'disconnected']

const MINUTE = 60_000
/** eBay is read every 5 minutes: after two missed reads a fault is real, after half an hour an old read is news. */
const TWO_READS_MS = 9 * MINUTE
const LATE_READ_MS = 30 * MINUTE

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const since = (at: Date, now: Date) => now.getTime() - at.getTime()
const ago = (at: Date, now: Date) => `${durationWords(since(at, now))} ago`

export function healthOf(source: HealthSource, now: Date): HealthView {
  const say = (tone: HealthView['tone'], words: string): HealthView => ({ id: source.id, name: source.label, tone, words, steps: [] })
  if (!source.isOn) return say('neutral', 'Switched off')
  // Meta: a key that ended or lacks a right is what a person must see to first; an answer refused before that is old news.
  const metaStands = !metaOf(source.kind) || (source.hasRight !== false && !(source.connectionStatus && SIGN_IN_ENDED.includes(source.connectionStatus)))
  if (source.lastFailureAt && metaStands) return say('danger', `Answer refused ${ago(source.lastFailureAt, now)}`)
  if (isMailSource(source.kind)) {
    const etsy = source.kind === 'ETSY_MAIL'
    if (source.lost) return say('danger', `${plural(source.lost, 'mail')} could not be read`)
    if (source.waiting) return say('warning', source.readOn === false ? `${plural(source.waiting, 'mail')} wait: reading is switched off` : `${plural(source.waiting, 'mail')} wait to be read`)
    if (source.notSetUp) return say('neutral', 'Not set up yet')
    if (!source.lastInAt) return say(etsy ? 'locked' : 'neutral', 'No mail yet')
    if (since(source.lastInAt, now) > source.silentAfterHours * 60 * MINUTE) return say('warning', `Silent: last mail ${ago(source.lastInAt, now)}`)
    return etsy ? say('locked', `Read only, last mail ${ago(source.lastInAt, now)}`) : say('success', `last mail ${ago(source.lastInAt, now)}`)
  }
  if (source.connectionStatus && SIGN_IN_ENDED.includes(source.connectionStatus)) return say('danger', 'The sign-in ended')
  if (source.kind === 'WHATSAPP_API') {
    if (source.notSetUp) return say('neutral', 'Not set up')
    if (source.lastReadError) return say('danger', 'Wrong app secret')
    if (!source.lastInAt) return say('neutral', 'No message yet')
    // Nobody may write for days, and Meta gives no sign of life in between: an old message is no fault, but no proof either.
    return say(since(source.lastInAt, now) > source.silentAfterHours * 60 * MINUTE ? 'neutral' : 'success', `last message ${ago(source.lastInAt, now)}`)
  }
  if (source.hasRight === false) return say('warning', metaOf(source.kind) ? 'A right is missing' : 'Connect again')
  const read = source.lastReadAt
  if (source.lastReadError && (!read || since(read, now) > TWO_READS_MS)) return say('danger', 'The last read broke')
  const late = read && since(read, now) > (source.readOn === undefined ? source.silentAfterHours * 60 * MINUTE : LATE_READ_MS)
  if (source.readOn === false && (!read || late)) return say('neutral', 'Reading is switched off')
  if (!read) return say('neutral', 'Not read yet')
  return late ? say('warning', `Silent: last read ${ago(read, now)}`) : say('success', `last read ${ago(read, now)}`)
}

const WORST: (HealthView['tone'])[] = ['danger', 'warning', 'neutral', 'locked', 'info', 'success']
/** One line per channel for the page's band: the worst account of the channel speaks; "1 of 2 live" when some are not. */
export function bandHealth(sources: readonly HealthSource[], now: Date): HealthView[] {
  const byChannel = new Map<string, HealthView[]>()
  for (const source of sources) byChannel.set(SOURCE_CHANNEL[source.kind], [...(byChannel.get(SOURCE_CHANNEL[source.kind]) ?? []), healthOf(source, now)])
  return [...byChannel].map(([channel, all]) => {
    const worst = [...all].sort((a, b) => WORST.indexOf(a.tone) - WORST.indexOf(b.tone))[0]
    const good = all.filter((h) => h.tone === 'success' || h.tone === 'locked').length
    const partly = good > 0 && good < all.length && worst.tone !== 'danger'
    return { ...worst, id: channel, name: channelName(channel), ...(partly ? { tone: 'warning' as Tone, words: `${good} of ${all.length} live` } : {}) }
  })
}

// ── One row of Messages › Settings ──────────────────────────────────

export interface SourceFacts extends HealthSource {
  connectionId: string | null
  markets: string[]
  address: string | null
  sendingAddress: string | null
  lastFailureWords: string | null
  /** Steps a person ticked: { "sending": "2026-12-24T…" }. */
  stepsDone: Record<string, unknown>
  testAskedAt: Date | null
  testOkAt: Date | null
  signInName: string | null
  /** eBay told us about a message by itself in the last days. */
  pushed?: boolean
  /** Do all locks let an answer of this account out today? */
  sendOn: boolean
  /** Is there a domain that takes our mails in? Without one no address can be made. */
  mailReady?: boolean
  /** The sender buyers of the own shop see; null = the business has none yet. */
  shopSender?: string | null
  /** Instagram, Messenger: the rights the key lacks, and how many different people wrote so far. */
  missingRights?: string[]
  people?: number
  /** WhatsApp: the address and the word that Meta must know; null = the server has no public address. */
  door?: { url: string; word: string } | null
}
/** So many different people are more than the testers of an app: Meta lets real buyers through. */
const MORE_THAN_TESTERS = 5

const AMAZON_HOME: Record<string, string> = { UK: 'co.uk', US: 'com', BE: 'com.be', TR: 'com.tr' }
const place = (facts: SourceFacts): string => {
  const markets = facts.markets
  if (markets.length === 1) return placeOf(markets[0], null)?.words.replace(/^the /, '') ?? markets[0]
  if (markets.length > 1) return markets.join(', ')
  if (facts.kind === 'EBAY_API') return facts.signInName ?? 'All countries'
  if (facts.kind === 'WHATSAPP_API' && facts.sendingAddress) return facts.sendingAddress
  return { AMAZON_MAIL: 'All countries', ETSY_MAIL: '1 shop', SHOP_MAIL: 'Your own shop', INSTAGRAM_API: 'Your account', MESSENGER_API: 'Your Facebook Page', WHATSAPP_API: 'Your number' }[facts.kind]
}

type Step = NonNullable<SourceView['steps']>[number]
/** What has to be done once, outside Nexus or here. A mail that came in proves the steps before it. */
function stepsOf(facts: SourceFacts, broken: boolean): Step[] {
  const step = (id: string, words: string, copy: string | null, by: Step['by'], done: boolean): Step => ({ id, words, copy, by, done })
  if (facts.kind === 'EBAY_API') return broken ? [step('connect', 'Sign in at eBay one more time', null, 'PERSON', false)] : []
  const ticked = (id: string) => typeof facts.stepsDone[id] === 'string'
  const came = facts.lastInAt !== null
  const meta = metaOf(facts.kind)
  if (meta) {
    if (facts.hasRight === false) return [step('right', `In Meta Business settings › System users: make a new key with these rights ticked. Put it in at ${META_SETTINGS}, then press Test`, META_CHAT_RIGHTS[meta].join(', '), 'NEXUS', false)]
    if (broken) return [step('key', `In Meta Business settings › System users: make a new key. Put it in at ${META_SETTINGS}, then press Test`, null, 'NEXUS', false)]
    const right = META_CHAT_RIGHTS[meta][0]
    return [step('review', `Let a friend write to your ${meta === 'INSTAGRAM' ? 'Instagram account' : 'Facebook Page'}. The chat must stand here after 10 minutes. It does not? Then Meta must check your app first: Meta for Developers › your app › App Review › “Advanced Access” for ${right}`, null, 'PERSON', ticked('review') || (facts.people ?? 0) >= MORE_THAN_TESTERS)]
  }
  if (facts.kind === 'WHATSAPP_API') {
    if (facts.notSetUp) return []
    // Meta asked for the address and got the right word back: both stand there.
    const known = (id: string) => ticked(id) || ticked('verified') || came
    return [
      step('address', 'In Meta for Developers › your app › WhatsApp › Configuration: put this address in at “Callback URL”', facts.door?.url ?? null, 'PERSON', known('address')),
      step('word', 'Put this word in at “Verify token”, then press “Verify and save”', facts.door?.word ?? null, 'PERSON', known('word')),
      step('fields', 'On the same page, at “Webhook fields”: switch on “messages” and “smb_message_echoes”', null, 'PERSON', ticked('fields') || came),
      step('test', 'Write a WhatsApp to your number from another phone. The chat must stand here after a moment', null, 'NEXUS', came),
    ]
  }
  if (facts.notSetUp) return []
  const test = (words: string) => step('test', words, null, 'NEXUS', facts.testOkAt !== null || came)
  switch (facts.kind) {
    case 'AMAZON_MAIL': return [
      step('sending', 'In Seller Central search for “Messaging Permissions” and add this address there. Our answers come from it', facts.sendingAddress, 'PERSON', ticked('sending') && facts.sendingAddress !== null),
      step('reading', 'In Seller Central search for “Notification Preferences”. Put this address in the 4 boxes of Messaging, and at Returns and Claims', facts.address, 'PERSON', ticked('reading') || came),
      test('Press Test. Nexus waits for Amazon’s mail'),
    ]
    case 'ETSY_MAIL': return [
      step('reading', 'In the mailbox of your Etsy account: forward every mail from Etsy to our reading address', facts.address, 'PERSON', ticked('reading') || came),
      test('Press Test. Nexus waits for Etsy’s next mail'),
    ]
    default: return [
      step('reading', 'In your service mailbox: forward every mail to our reading address', facts.address, 'PERSON', ticked('reading') || came),
      test('Press Test, then write a mail to your service mailbox. It must come in here'),
    ]
  }
}

export const NO_DOMAIN = 'First make the mailbox for the chats: Settings › Mail.'
/** What is wrong, or why the steps are needed, in one or two sentences; null = nothing to say. */
function reasonOf(facts: SourceFacts, at: { signedOut: boolean; open: number; troubled: boolean }): string | null {
  const channel = channelName(SOURCE_CHANNEL[facts.kind])
  const meta = metaOf(facts.kind)
  // For Meta the words are Nexus's own, with Meta's in them; a key that ended or lacks a right is said first.
  if (facts.lastFailureAt && !(meta && (at.signedOut || facts.hasRight === false))) return meta ? `An answer did not go out. ${facts.lastFailureWords ?? ''}`.trim() : `${channel} refused an answer${facts.lastFailureWords ? `: “${facts.lastFailureWords.slice(0, 300)}”` : '.'}`
  if (at.signedOut) return meta || facts.kind === 'WHATSAPP_API' ? 'The sign-in at Meta ended. Until a new key is in, no chat comes in and no answer goes out.' : `The sign-in at ${channel} ended. Sign in there one more time.`
  if (facts.hasRight === false && meta) return `Your key at Meta has no right to ${channel} chats: ${(facts.missingRights ?? []).join(', ')}. Ads go on.`
  if (facts.hasRight === false) return 'This account was connected before eBay had this right. Sign in at eBay one more time. Listings and stock go on.'
  if (facts.lastReadError && at.troubled) return facts.lastReadError
  // Many shops have no WhatsApp: until somebody presses "Set up" nothing is to do and nothing is said.
  if (facts.kind === 'WHATSAPP_API' && facts.notSetUp) return null
  if (!at.open && !facts.notSetUp) return null
  return `${needOf(facts) ?? ''}${facts.notSetUp && facts.mailReady === false ? ` ${NO_DOMAIN}` : ''}`.trim() || null
}
function needOf(facts: SourceFacts): string | null {
  switch (facts.kind) {
    case 'AMAZON_MAIL': return facts.lastInAt ? 'Mails of buyers come in. Amazon takes an answer only from an address it knows, so step 1 is still to do.' : 'Amazon has no other way: buyer mails must come to us by e-mail. About 5 minutes, one time.'
    case 'ETSY_MAIL': return 'Etsy lets no program read its messages. Its notice mails tell us that somebody wrote.'
    case 'INSTAGRAM_API': case 'MESSENGER_API': return 'Meta tells no program whether it has checked your app. Before that it gives only the chats of people who have a role in the app or on the Page. So try it out one time.'
    case 'WHATSAPP_API': return 'You need first: a WhatsApp Business account at Meta with your number, in the same Meta app as your ads. Nexus can read these chats. It cannot answer them yet, so you answer in the WhatsApp Business app on your phone. Keep the number in that app too (Meta calls this “coexistence”).'
    case 'SHOP_MAIL': return 'Messages of your own shop come by e-mail. The chat window of Shopify Inbox cannot be read: switch it off, or answer it in Shopify.'
    default: return null
  }
}

/** Everything the Settings page says about one account. */
export function sourceView(facts: SourceFacts, now: Date): SourceView {
  const health = healthOf(facts, now)
  const mail = isMailSource(facts.kind)
  const signedOut = !mail && !!facts.connectionStatus && SIGN_IN_ENDED.includes(facts.connectionStatus)
  const broken = signedOut || facts.hasRight === false
  const meta = metaOf(facts.kind)
  const whatsApp = facts.kind === 'WHATSAPP_API'
  const steps = stepsOf(facts, broken)
  const open = steps.filter((s) => !s.done).length
  const off = facts.sendOn ? null : 'Sending is switched off'

  const lastRead = facts.lastReadAt ? `Last read ${ago(facts.lastReadAt, now)}` : 'Not read yet'
  const lastMail = facts.lastInAt ? `Last mail ${ago(facts.lastInAt, now)}` : 'No mail came in'
  // An answer that was refused says nothing about reading: that goes on.
  const reads = facts.lastFailureAt ? healthOf({ ...facts, lastFailureAt: null }, now).tone : health.tone
  const live = reads === 'success' || reads === 'locked'
  const read: SourceView['read'] = mail
    ? { words: facts.lastInAt ? { AMAZON_MAIL: 'By forwarded e-mail', ETSY_MAIL: 'By Etsy’s notice mail', SHOP_MAIL: 'By e-mail' }[facts.kind as 'SHOP_MAIL'] : 'Not yet', detail: lastMail, live: false }
    : broken ? { words: 'Not yet', detail: signedOut ? 'The sign-in ended' : 'The right to read is missing', live: false }
      : whatsApp ? { words: facts.lastInAt ? 'Live' : 'Not yet', detail: facts.lastInAt ? `Last message ${ago(facts.lastInAt, now)}` : 'Meta tells us each message', live: !!facts.lastInAt && live }
        : { words: !live ? 'Not now' : facts.pushed ? 'Live' : 'Every 5 minutes', detail: live && facts.pushed ? 'eBay tells us at once' : lastRead, live: live && !!facts.pushed }

  const intoMeta = (platform: 'INSTAGRAM' | 'MESSENGER') => (broken ? { words: 'Not yet', detail: signedOut ? 'The sign-in ended' : 'The right to send is missing', locked: false } : { words: `Into ${META_NAME[platform]}`, detail: off ?? '24 h, then 6 days by hand', locked: false })
  const send: SourceView['send'] = {
    AMAZON_MAIL: facts.sendingAddress && steps[0]?.done ? { words: 'By e-mail through Amazon', detail: off ?? 'Text only, no links', locked: false } : { words: 'Not yet', detail: 'Answers need these steps', locked: false },
    EBAY_API: broken ? { words: 'Not yet', detail: signedOut ? 'The sign-in ended' : 'The right to send is missing', locked: false } : { words: 'eBay Messages', detail: off ?? 'Text; no outside links', locked: false },
    SHOP_MAIL: facts.shopSender ? { words: `From ${facts.shopSender}`, detail: off ?? 'Links are fine', locked: false } : { words: 'Not yet', detail: 'The business has no e-mail address yet (Settings › Company)', locked: false },
    ETSY_MAIL: { words: 'Only inside Etsy', detail: 'Nexus copies, you paste', locked: true },
    INSTAGRAM_API: intoMeta('INSTAGRAM'),
    MESSENGER_API: intoMeta('MESSENGER'),
    WHATSAPP_API: { words: 'Only in WhatsApp', detail: 'Nexus copies, you paste', locked: true },
  }[facts.kind]
  if (facts.notSetUp && !send.locked) Object.assign(send, { words: 'Not yet', detail: 'Set it up first' })

  const why = reasonOf(facts, { signedOut, open, troubled: health.tone !== 'success' && health.tone !== 'locked' })

  const market = facts.markets.length === 1 ? facts.markets[0] : facts.markets.includes('IT') || !facts.markets.length ? 'IT' : facts.markets[0]
  const readOff = facts.readOn === false ? 'The server switch for reading is off.' : null
  // OPEN is a link and always works; its `held` speaks for the Test that stands in the steps.
  const action: SourceView['action'] = whatsApp ? (facts.notSetUp ? { kind: 'SETUP', words: 'Set up', url: null, held: facts.door === null ? 'The server has no public address yet, so Meta cannot reach it.' : null } : { kind: 'TEST', words: 'Test', url: null, held: signedOut ? 'Put a new key in first.' : 'Write a WhatsApp to your number. Nexus sees it by itself.' })
    : meta ? { kind: 'TEST', words: 'Test', url: null, held: facts.isOn ? readOff : 'This account is switched off.' }
    : broken ? { kind: 'CONNECT', words: 'Connect again', url: null, held: null }
      : mail && facts.notSetUp ? { kind: 'SETUP', words: 'Set up', url: null, held: facts.mailReady === false ? NO_DOMAIN : null }
        : facts.kind === 'AMAZON_MAIL' && open > 0 ? { kind: 'OPEN', words: `Open Amazon${facts.markets.length === 1 ? ` ${market}` : ''}`, url: `https://sellercentral.amazon.${AMAZON_HOME[market] ?? market.toLowerCase()}/`, held: readOff }
          : { kind: 'TEST', words: 'Test', url: null, held: facts.isOn ? readOff : 'This account is switched off.' }

  return {
    id: facts.id, kind: facts.kind, connectionId: facts.connectionId, label: facts.label, markets: facts.markets, address: whatsApp ? null : facts.address, sendingAddress: facts.sendingAddress, isOn: facts.isOn,
    lastInAt: facts.lastInAt?.toISOString() ?? null, lastReadAt: facts.lastReadAt?.toISOString() ?? null,
    health: { ...health, steps: steps.map(({ id, words, done }) => ({ id, words, done })) },
    channel: SOURCE_CHANNEL[facts.kind], place: place(facts), read, send, why, steps, action, testAskedAt: facts.testAskedAt?.toISOString() ?? null, testOkAt: facts.testOkAt?.toISOString() ?? null,
  }
}
