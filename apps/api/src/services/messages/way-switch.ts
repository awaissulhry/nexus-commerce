/**
 * Messages › Settings — "Answers from Nexus go out": the switch of each channel, what starts with it, and the press itself.
 *
 *   readWays    one line per channel this business has: on or off, since when, by whom, and what stands in the way
 *   readWayAsk  the window before "On": everything that starts with it, with today's numbers, and what stays where it is
 *   switchWay   On or Off. Off counts from the same moment for everything that has not left yet.
 *
 * NOTHING FROM BEFORE GOES OUT. What stands in the queue at the press is a draft again; a draft and a message that says "sending is off" stay
 * what they are; a note of a return that was written before does not leave (returns/desk/note.ts); a message of Claude that was asked for while
 * the channel was off is refused and goes back to a person (its preview said "dry run"), also where Claude's changes need no approval. The sender
 * looks once more (send.service.ts, `deliver`).
 */
import type { Prisma } from '@prisma/client'
import { MESSAGE_WAYS, WAY_NAMES, type MessageRoute, type MessageWay, type WayAsk, type WayAskLine, type WayView } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import { EBAY_MESSAGE_SCOPE } from '../cx/connectors/ebay/scopes.js'
import { backToDraft } from './automation/send-alone.js'
import { engineHeld, mayGoByItself } from './automation/locks.js'
import { holdSettings, readRules, readState } from './automation/rule-store.js'
import { hashOf } from './automation/rule-text.js'
import { stampOf } from './automation/send-yes.js'
import { claudeMayWrite, FIRST_ROUTE, readSwitches, routesOf, routeState, SERVER_STOPS, type Switches, wordsOf } from './message-ways.js'
import { readPeople } from './people.js'
import { refuse } from './refusal.js'
import { BEFORE_THE_SWITCH, databaseNow, UNDO_SECONDS } from './send.service.js'
import { metaReady } from './sources/meta-ready.js'
import { SIGN_IN_ENDED } from './source-health.js'

/** The window's numbers are true for so long; after it the page reads them again before anybody says yes. */
const ASK_LIVES_MS = 30 * 60_000
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
/** "your own shop" inside a sentence, "eBay" at its start. */
const nameIn = (way: MessageWay) => (way === 'EMAIL' ? 'your own shop' : WAY_NAMES[way])
/** Claude starts a talk about an order (`send-customer-message`) on these ways; it answers in a chat (`answer-buyer`) on every way. */
const CLAUDE: readonly MessageWay[] = ['AMAZON', 'EBAY', 'EMAIL']
const CLAUDE_TOOL = 'send-customer-message'
const ANSWER_TOOL = 'answer-buyer'
/** One text to the buyers of many orders: each request of it waits for a person. */
const MANY_TOOL = 'message-buyers'
const NO_YES = 'Settings › AI › Claude says that Claude’s changes need no approval'
/** The channels of a chat, an order or a return that hang on this way. */
const CHANNELS: Record<MessageWay, string[]> = { AMAZON: ['AMAZON'], EBAY: ['EBAY'], EMAIL: ['SHOPIFY', 'WOOCOMMERCE', 'MANUAL'], INSTAGRAM: ['INSTAGRAM'], MESSENGER: ['MESSENGER'] }

interface Ready { there: boolean; held: string | null; fix: WayView['fix'] }
/** Is an account of this channel connected, and could it send? */
async function readyOf(): Promise<Record<MessageWay, Ready>> {
  const [all, mailSources, instagram, messenger] = await Promise.all([listActiveConnections(), prisma.messageSource.findMany({ where: { kind: { in: ['SHOP_MAIL', 'AMAZON_MAIL'] } }, select: { kind: true } }), metaReady('INSTAGRAM'), metaReady('MESSENGER')])
  const own = all.filter(isOwnConnection)
  const of = (...types: string[]) => own.filter((account) => types.includes(account.channelType))
  const well = (account: (typeof own)[number]) => !SIGN_IN_ENDED.includes(account.authStatus)
  const ebay = of('EBAY')
  const channels = { words: 'Open Channels', href: '/channels' }
  const meta = (ready: { there: boolean; held: string | null }): Ready => ({ there: ready.there, held: ready.held, fix: ready.held ? { words: 'Open Meta', href: '/channels?type=meta&part=connection' } : null })
  return {
    AMAZON: { there: of('AMAZON').length > 0, held: of('AMAZON').some(well) ? null : 'The sign-in at Amazon ended. Connect it again first.', fix: of('AMAZON').some(well) ? null : channels },
    EBAY: {
      there: ebay.length > 0,
      held: ebay.some((account) => well(account) && account.grantedScopes.includes(EBAY_MESSAGE_SCOPE)) ? null : 'eBay did not give Nexus the right to messages yet. Press “Connect again” at the eBay account below first.', fix: null,
    },
    EMAIL: { there: of('SHOPIFY', 'WOOCOMMERCE').length > 0 || mailSources.some((source) => source.kind === 'SHOP_MAIL'), held: null, fix: null },
    INSTAGRAM: meta(instagram), MESSENGER: meta(messenger),
  }
}

async function viewOf(way: MessageWay, ready: Ready, switches: Switches, people: readonly { id: string; name: string }[], rule: ClaudeRule): Promise<WayView> {
  const state = routeState(FIRST_ROUTE[way], switches)
  const word = switches.words[way]
  const claude = !state.open && CLAUDE.includes(way) && await claudeMayWrite(way as 'EBAY', switches)
  const byMail = way === 'AMAZON' && state.open && !switches.mails ? ' An answer to a buyer who wrote goes by mail: that waits until the mail is set up.' : ''
  const words = state.open ? `What you send in a chat goes to the buyer.${byMail}`
    : word?.on && state.stopped ? `A person switched it on, but nothing goes out. ${state.stopped}`
      : `Nothing you write in a chat goes to the buyer.${!claude ? '' : rule.alone ? ` Only a message of Claude goes out, as before, and without a yes: ${NO_YES}.` : ' Only a message of Claude that a person said yes to goes out, as before.'}`
  const held = state.open ? null : state.stopped ?? ready.held
  return {
    way, name: WAY_NAMES[way], isOn: word ? word.on : state.open, by: word ? 'PERSON' : state.open ? 'SERVER' : null, at: word?.at ?? null, person: word ? people.find((p) => p.id === word.by)?.name ?? null : null, words, held,
    fix: !held ? null : state.stopped === SERVER_STOPS ? null : state.stopped ? { words: 'Set up the mail', href: '/settings/mail' } : ready.fix,
  }
}

/** One line per channel this business has. A channel nobody connected has no line; one that is on stays, so that it can be put off. */
export async function readWays(): Promise<{ ways: WayView[] }> {
  const [ready, switches, { people }, rule] = await Promise.all([readyOf(), readSwitches(), readPeople(), claudeRule()])
  const views = await Promise.all(MESSAGE_WAYS.map((way) => viewOf(way, ready[way], switches, people, rule)))
  return { ways: views.filter((view) => ready[view.way].there || view.isOn) }
}
export const wayIn = (value: unknown): MessageWay => MESSAGE_WAYS.find((way) => way === value) ?? refuse('NOT_FOUND', 'This channel is not here.')

/** What would write to buyers of this way BY ITSELF once it is On: the short notes of returns, Claude without a yes, automatic messages. */
async function aloneOn(way: MessageWay, now: Date) {
  const channels = CHANNELS[way]
  const [claude, state, rules] = await Promise.all([claudeRule(), readState(), readRules()])
  const yesAlone = way === 'EBAY' || way === 'EMAIL' ? await yesByItself(channels) : false
  const alone = rules.filter((rule) => rule.channels.some((channel) => channels.includes(channel)) && mayGoByItself({ automation: state.automation, sendYesAt: state.sendYesAt, pausedAt: state.pausedAt, rule, open: true }, now))
  return { claude, state, yesAlone, alone: engineHeld() ? [] : alone }
}
/**
 * The same as one word: it changes when anything that would go by itself changes (another message, other words of it, another limit), never with
 * the numbers of the window. For a yes that comes later than the window (a request in Approvals): `switchWay` itself wants fresh numbers.
 */
export async function aloneStamp(way: MessageWay, now = new Date()): Promise<string> {
  const { claude, state, yesAlone, alone } = await aloneOn(way, now)
  return hashOf(JSON.stringify([way, yesAlone, claudeAlone(way, claude), alone.map(stampOf).sort(), alone.length ? state.dailyMax : 0]))
}

/** What starts with the switch, and what stays. Every number is counted now; nothing is changed. */
export async function readWayAsk(way: MessageWay, now = new Date()): Promise<WayAsk> {
  const channels = CHANNELS[way]
  const routes = routesOf(way)
  const out = { direction: 'OUT', deletedAt: null, route: { in: routes as string[] } }
  const notes = way === 'EBAY' || way === 'EMAIL'
  const [ready, switches, queued, drafts, unsent, returns, waitingNotes, claude, { claude: rule, state, yesAlone, alone }] = await Promise.all([
    readyOf(), readSwitches(),
    prisma.buyerMessage.count({ where: { ...out, status: 'QUEUED' } }), prisma.buyerMessage.count({ where: { ...out, status: 'DRAFT' } }), prisma.buyerMessage.count({ where: { ...out, status: 'DRY_RUN' } }),
    notes ? prisma.return.count({ where: { channel: { in: channels }, closedAt: null, status: { in: ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTING'] } } }) : 0,
    notes ? prisma.returnChannelStep.findMany({ where: { channel: { in: channels }, state: 'WAITS' }, take: 500, select: { payload: true } }) : [],
    claudeWaits(way), aloneOn(way, now),
  ])
  const line = (id: string, words: string, tone: WayAskLine['tone'] = 'plain'): WayAskLine => ({ id, words, tone })
  const starts: WayAskLine[] = [line('answers', 'When you press Send in a chat, the buyer gets the message 10 seconds later. In these 10 seconds you can take it back. After that nobody can.')]
  if (notes) starts.push(yesAlone
    ? line('returns', `Returns: a yes, a no or a swap also sends the buyer a short note. “Say yes by itself” is on in Returns › Rules, so a note can go to a buyer without a press. ${plural(returns, 'return is', 'returns are')} open now.`, 'warning')
    : line('returns', `Returns: when you say yes, no or swap, the buyer also gets a short note. ${plural(returns, 'return is', 'returns are')} open now.`))
  starts.push(claudeAlone(way, rule)
    ? line('claude', `Claude: ${NO_YES}. So a message that Claude writes goes to the buyer without a yes.${rule.paused ? ' Claude is paused now: until somebody lets it go on, each message waits for a yes.' : ''}`, 'warning')
    : line('claude', `Claude: a message that Claude wrote goes out after a person says yes to it, never before. ${claude.live ? `${plural(claude.live, 'message waits', 'messages wait')} for a yes now.` : 'None waits now.'}`))
  if (['AMAZON', 'EBAY', 'EMAIL'].includes(way)) starts.push(alone.length
    ? line('automatic', `Automatic: ${alone.map((rule) => `“${rule.name}”`).join(', ')} ${alone.length === 1 ? 'goes' : 'go'} to buyers without a press, at most ${state.dailyMax} a day in all.`, 'warning')
    : line('automatic', state.automation === 'OFF' ? 'Automatic messages are off. They stay off.' : 'Automatic messages stay drafts. A person sends each one.'))
  const oldNotes = waitingNotes.filter((step) => !!(step.payload as { note?: unknown } | null)?.note).length
  const stays = [
    ...(queued ? [line('queued', `${plural(queued, 'message that waited to go becomes a draft again.', 'messages that waited to go become drafts again.')}`)] : []),
    ...(drafts ? [line('drafts', `${plural(drafts, 'draft stays a draft.', 'drafts stay drafts.')} You send each one, or you delete it.`)] : []),
    ...(unsent ? [line('unsent', `${plural(unsent, 'message says', 'messages say')} “Not sent: sending is off”. ${unsent === 1 ? 'It stays' : 'They stay'} here and ${unsent === 1 ? 'does' : 'do'} not go. Press “Send again” in the chat where you still want it.`)] : []),
    ...(claude.old ? [line('claude', `${plural(claude.old, 'message of Claude was', 'messages of Claude were')} written before. ${claude.old === 1 ? 'It does' : 'They do'} not go, also not after a yes. Ask Claude again where you still want one.`)] : []),
    ...(oldNotes ? [line('notes', `${plural(oldNotes, 'note about a return was', 'notes about returns were')} written before. ${oldNotes === 1 ? 'It does' : 'They do'} not go.`)] : []),
  ]
  const { open, stopped } = routeState(FIRST_ROUTE[way], switches)
  return { way, name: WAY_NAMES[way], held: open ? null : stopped ?? ready[way].held, starts, stays: stays.length ? stays : [line('nothing', 'Nothing waits from before.')], readAt: now.toISOString() }
}

/** `alone`: a first message about an order goes without a yes; `answersAlone`: an answer in a chat does. */
interface ClaudeRule { alone: boolean; answersAlone: boolean; paused: boolean }
/** Does anything of Claude go to buyers of this way without a yes? */
const claudeAlone = (way: MessageWay, rule: ClaudeRule): boolean => rule.answersAlone || (rule.alone && CLAUDE.includes(way))
/**
 * Does a message of Claude go without a person's yes? So it is while "Claude's changes need no approval" is on (agents/claude-trust.service.ts, NA)
 * and writing to buyers is not off for Claude; while Claude is paused each one waits for a person after all. Only read here, never changed.
 * Its two rows are read as `autonomyOf` and `claudeOffTools` read them: that service brings every tool of Claude with it, far too much for a page
 * of switches. The test presses the service's own switches, so the two cannot drift apart unseen.
 */
async function claudeRule(): Promise<ClaudeRule> {
  const [autonomy, off] = await Promise.all([
    prisma.agentAutonomy.findFirst({ select: { claudeNoApprovalAt: true, autoPausedAt: true } }),
    prisma.agentTool.findMany({ where: { name: { in: [CLAUDE_TOOL, ANSWER_TOOL] }, claudeTrust: 'off' }, select: { name: true } }),
  ])
  const goes = (tool: string) => !!autonomy?.claudeNoApprovalAt && !off.some((row) => row.name === tool)
  return { alone: goes(CLAUDE_TOOL), answersAlone: goes(ANSWER_TOOL), paused: !!autonomy?.autoPausedAt }
}
/**
 * Messages of Claude to buyers of these channels that did not run yet, on their own or as a step of a plan. A first message: the order in the
 * request says which channel, its preview says whether the way was open when it was asked for. One that was asked for while it was shut never goes:
 * the re-check before it runs meets another `mode` (agent-fleet/approval-inbox.service.ts, MATERIAL_PREVIEW_FIELDS). An answer in a chat and a text
 * to many are asked for only while the way is open; their previews name the channel.
 */
async function claudeWaits(way: MessageWay): Promise<{ live: number; old: number }> {
  const channels = CHANNELS[way]
  const select = { toolName: true, args: true, preview: true } as const
  const open = { in: ['pending', 'scheduled'] }
  const toolName = { in: [CLAUDE_TOOL, ANSWER_TOOL, MANY_TOOL] }
  const rows = (await Promise.all([
    prisma.agentApproval.findMany({ where: { toolName, status: open }, take: 500, select }),
    prisma.agentPlanStep.findMany({ where: { toolName, status: 'pending', approval: { status: open } }, take: 500, select }),
  ])).flat().map((row) => {
    const preview = (row.preview ?? {}) as { mode?: unknown; channel?: unknown; lines?: unknown }
    return { ...row, preview, live: String(preview.mode ?? '').startsWith('live') }
  })
  const here = (one: { channel?: unknown } | null | undefined) => typeof one?.channel === 'string' && channels.includes(one.channel)
  const answers = rows.filter((row) => row.toolName === ANSWER_TOOL && row.live && here(row.preview)).length
  const many = rows.filter((row) => row.toolName === MANY_TOOL && row.live)
    .reduce((sum, { preview }) => sum + (Array.isArray(preview.lines) ? preview.lines.filter((one: { channel?: unknown; goes?: unknown } | null) => here(one) && one?.goes === true).length : 0), 0)
  const first = rows.flatMap((row) => { const id = (row.args as { orderId?: unknown } | null)?.orderId; return row.toolName === CLAUDE_TOOL && typeof id === 'string' ? [{ id, live: row.live }] : [] })
  // No order comes from Instagram or Messenger.
  const mine = new Set(first.length && CLAUDE.includes(way) ? (await prisma.order.findMany({ where: { id: { in: [...new Set(first.map((row) => row.id))] }, channel: { in: channels as never } }, select: { id: true } })).map((order) => order.id) : [])
  const asked = first.filter((row) => mine.has(row.id))
  return { live: asked.filter((row) => row.live).length + answers + many, old: asked.filter((row) => !row.live).length }
}
/** Does Nexus say yes to a return by itself on one of these channels? Then its note goes without a press too. */
async function yesByItself(channels: string[]): Promise<boolean> {
  const [{ deskContext }, { returnActionsOn }] = await Promise.all([import('../returns/desk/facts.js'), import('../returns/desk/channel-steps.js')])
  const { book } = await deskContext(new Date())
  return channels.some((channel) => returnActionsOn(channel) && book.base(channel).autoYes)
}

/**
 * On or Off. On needs the window: `readAt` is the moment its numbers were counted, and an old one is asked again. The word is written first and the
 * queue is cleaned second, so a message that leaves at this very moment meets the word right before the wire.
 */
export async function switchWay(way: MessageWay, input: Record<string, unknown>, who: { actor: string; isOwner: boolean }, now = new Date()): Promise<{ way: WayView; back: number }> {
  const { actor } = who
  const on = typeof input.on === 'boolean' ? input.on : refuse('BAD_INPUT', 'Say on or off.')
  if (on && !who.isOwner) refuse('HELD', 'Only an owner can let answers go to buyers. Ask an owner.')
  const [ready, switches] = await Promise.all([readyOf(), readSwitches()])
  const was = routeState(FIRST_ROUTE[way], switches)
  const same = switches.words[way] ? switches.words[way]!.on === on : was.open === on && on
  let since: Date | null = null
  if (!same) {
    if (on) {
      const held = was.stopped ?? ready[way].held
      if (held) refuse('HELD', held)
      const age = typeof input.readAt === 'string' ? now.getTime() - Date.parse(input.readAt) : NaN
      if (!(age > -60_000 && age < ASK_LIVES_MS)) refuse('VERSION', 'These numbers are old. They are read again now: look at them, then press again.')
    }
    since = await prisma.$transaction(async (tx) => {
      // The row is held, then the one word in it changes: two channels pressed at once both stay.
      const row = await holdSettings(tx, actor)
      const at = await databaseNow(tx)
      await tx.messageSettings.update({ where: { id: row.id }, data: { updatedBy: actor, ways: { ...wordsOf(row.ways), [way]: { on, at: at.toISOString(), by: actor } } as unknown as Prisma.InputJsonValue } })
      await tx.auditLog.create({ data: { userId: actor, entityType: 'MessageSettings', entityId: workspaceIdForQuery(), action: `message-way.${on ? 'on' : 'off'}`, before: { channel: WAY_NAMES[way], answersGoOut: was.open }, after: { channel: WAY_NAMES[way], answersGoOut: on } } })
      return at
    })
  }
  const routes: MessageRoute[] = routesOf(way)
  const why = on ? { code: 'BEFORE_SWITCH', words: BEFORE_THE_SWITCH } : { code: 'SENDING_OFF', words: `Answers for ${nameIn(way)} were switched off before it left.` }
  let back = 0
  if (since) {
    // On: only what was queued before; a press of this very second goes. Off: everything that has not left.
    const before = on ? { sendAfter: { lt: new Date(since.getTime() + UNDO_SECONDS * 1000) } } : {}
    for (const { id } of await prisma.buyerMessage.findMany({ where: { status: 'QUEUED', route: { in: routes }, direction: 'OUT', ...before }, select: { id: true } })) if (await backToDraft(id, why)) back++
  }
  const [after, { people }, rule] = await Promise.all([readSwitches(), readPeople(), claudeRule()])
  return { way: await viewOf(way, ready[way], after, people, rule), back }
}
