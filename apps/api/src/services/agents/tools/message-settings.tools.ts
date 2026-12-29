/**
 * Messages for Claude — Messages › Settings: `message-settings` reads it, `set-message-settings` changes it through the page's own services
 * (messages/settings-store.ts, way-switch.ts).
 *
 * THE SWITCH OF A CHANNEL ("Answers from Nexus go out") is what stands between Nexus and every buyer of that channel.
 *   Off   a brake: it runs at once, without a yes, also while Claude is paused (`brakeFor`).
 *   On    always waits for a person (person-locks.ts), and only an OWNER's approval runs it. The request shows everything the page's window says
 *         (`readWayAsk`). The page wants a yes within 30 minutes, because its numbers grow old; a request may wait for days. So the run counts again,
 *         and refuses when anything that would go BY ITSELF is another than the owner read (`aloneStamp`).
 *
 * How long chats are kept, and the reading address of an account, stay a person's on the page: the first deletes for good, the second is work at the
 * channel. No address of a mailbox and no secret word of a webhook is given to Claude.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { checkMessage } from '@nexus/shared/message-check'
import { DEFAULT_GOAL_HOURS } from '@nexus/shared/message-clock'
import { channelName, MESSAGE_CHANNELS, MESSAGE_TOPICS, MESSAGE_WAYS, TOPIC_WORDS, WAY_NAMES, type MessageSettingsView, type MessageTopic, type MessageWay, type SourceView } from '@nexus/shared/messages'
import { readPeople } from '../../messages/people.js'
import { readSettings, saveSettings } from '../../messages/settings-store.js'
import { readSources } from '../../messages/source-read.js'
import { resetClocks } from '../../messages/thread-store.js'
import { aloneStamp, readWayAsk, readWays, switchWay } from '../../messages/way-switch.js'
import { personLockOf } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult, ToolUndo } from '../tool-types.js'
import { leakIn } from './leak-check.js'
import { inWords } from './message-refusal.js'
import { staleRefusal } from './stale-preview.js'

const PAGE = 'Messages › Settings'
const HEALTH = { success: 'good', warning: 'look at it', danger: 'broken', neutral: 'not working yet', info: 'good', locked: 'read only' } as const
/** An address in the words of a channel ("… user unknown: x@example.test") may be a buyer's. */
const withoutAddresses = (words: string) => words.replace(/[^\s<>“”"(),;:]+@[^\s<>“”"(),;:]+/g, '(an address)')
const topicName = (topic: MessageTopic | 'ALL') => (topic === 'ALL' ? 'All other chats' : TOPIC_WORDS[topic].words)
const hours = (n: number | undefined) => (n === undefined ? null : `${n} h`)

// ── message-settings ────────────────────────────────────────────────

const accountOf = (source: SourceView) => {
  const left = (source.steps ?? []).filter((step) => !step.done).map((step) => ({ what: step.words, by: step.by === 'NEXUS' ? 'Nexus, after a press on the page' : 'a person' }))
  return {
    account: source.label, channel: channelName(source.channel ?? ''), place: source.place ?? null, on: source.isOn, health: { is: HEALTH[source.health.tone], words: source.health.words },
    reads: source.read ? [source.read.words, source.read.detail].join('. ') : null, answers: source.send ? [source.send.words, source.send.detail].filter(Boolean).join('. ').replace(/<?[^\s<>]+@[^\s<>]+>?/g, 'the address of the shop') : null,
    lastMessageAt: source.lastInAt, ...(source.why ? { why: withoutAddresses(source.why) } : {}), ...(left.length ? { leftToDo: left } : {}),
  }
}

const messageSettings: AgentTool = {
  name: 'message-settings',
  title: 'Read the settings of Messages',
  category: 'comms',
  description:
    'How Messages is set up in this business: on which channels answers from Nexus go out to buyers and why not on the others; each account with its health, what it reads and how it answers; '
    + 'what is left to set up and who does it; the reply goals; who answers which topic; the people who can answer (their ids); the signature; how long chats are kept. '
    + 'Read it when an answer does not go out, or before update-buyer-chats assigns a chat. set-message-settings changes it.',
  input: z.object({}),
  requires: [F.messagesView],
  riskTier: 'low',
  readOnly: true,
  handler: (_args, ctx) => inWords(async () => {
    const [{ ways }, { sources }, settings, { people }] = await Promise.all([readWays(), readSources(), readSettings(), readPeople()])
    const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? 'Somebody who left the team'
    const accounts = sources.map(accountOf)
    return {
      ok: true,
      data: {
        answersGoOut: ways.map((way) => ({ channel: way.way, name: way.name, on: way.isOn, words: way.words, switchedBy: way.by === 'SERVER' ? 'a line on the server' : way.person, switchedAt: way.at, ...(way.held ? { cannotBeSwitchedOnNow: way.held } : {}), ...(way.fix ? { doThisFirst: `${way.fix.words} (${way.fix.href})` } : {}) })),
        onlyOnTheirOwnPage: 'Etsy and WhatsApp: Nexus shows the chats, and a person answers on Etsy or in WhatsApp.',
        whoMaySwitch: `Off: everybody who may manage messages, and set-message-settings at once. On: only an owner, on ${PAGE} or by approving the request of set-message-settings.`,
        accounts, leftToSetUp: accounts.flatMap((one) => (one.leftToDo ? [`${one.channel} (${one.account}): ${one.leftToDo[0].what}`] : [])),
        replyGoals: { hoursPerChannel: settings.goals, words: `A channel without a goal of its own has ${DEFAULT_GOAL_HOURS} hours; Amazon counts 24 hours whatever stands here. A clock is red ${settings.redBeforeHours} hours before its end.`, redBeforeHours: settings.redBeforeHours },
        whoAnswers: settings.owners.map((row) => ({ topic: row.topic, about: topicName(row.topic), personId: row.userId, name: nameOf(row.userId) })),
        people: people.map((person) => ({ id: person.id, name: person.name, ...(person.id === ctx.userId ? { you: 'the person you work for' } : {}) })),
        signature: { on: settings.signatureOn, text: settings.signature, words: 'It stands under e-mails of the own shop only. Amazon and eBay answers never carry it.' },
        keeping: `The name and the address go out of a chat after ${settings.keepMonths} months; on Amazon 30 days after delivery (Amazon’s rule). A person changes it on ${PAGE}.`,
        englishLines: settings.translateIn ? 'What a buyer writes gets an English line by itself.' : 'What a buyer writes is not translated by itself.',
        page: '/messages/settings',
      },
    }
  }),
}

// ── set-message-settings ────────────────────────────────────────────

const flag = z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean())
const GOAL = (channel: string) => z.coerce.number().int().min(1).max(720).nullable().optional().describe(`hours to answer on ${channel}; null = no goal of its own`)
const OWNER_TOPICS = [...MESSAGE_TOPICS, 'ALL'] as const
const INPUT = z.object({
  action: z.enum(['settings', 'channel-off', 'channel-on']).describe('settings: goals, who answers, the signature · channel-off: answers from Nexus stop on one channel, at once · channel-on: they go out there; a person decides, and only an owner’s approval counts'),
  channel: z.enum(MESSAGE_WAYS).optional().describe('channel-off and channel-on: which one (EMAIL = your own shop, by e-mail)'),
  goals: z.object(Object.fromEntries(MESSAGE_CHANNELS.map((channel) => [channel, GOAL(channelName(channel))])) as Record<(typeof MESSAGE_CHANNELS)[number], ReturnType<typeof GOAL>>).optional().describe('settings: hours to answer a buyer, per channel; what you leave out stays'),
  redBeforeHours: z.coerce.number().int().min(1).max(24).optional().describe('settings: a clock turns red so many hours before its end'),
  whoAnswers: z.array(z.object({
    topic: z.enum(OWNER_TOPICS).describe('the topic, or ALL = every chat that no other line fits'),
    person: z.string().trim().min(1).max(120).describe('an id or a name of message-settings (people), or "nobody"'),
  })).min(1).max(OWNER_TOPICS.length).optional().describe('settings: who gets the new chats of a topic; topics you leave out stay. Chats that have somebody already keep them'),
  signature: z.string().trim().max(300).nullable().optional().describe('settings: the words under every e-mail of the own shop; null takes them away'),
  signatureOn: flag.optional().describe('settings: put the signature under these e-mails, or not'),
})
type Args = z.infer<typeof INPUT>
const SETTINGS = ['goals', 'redBeforeHours', 'whoAnswers', 'signature', 'signatureOn'] as const
/** The brake: this call does nothing but switch one channel off. */
const onlyOff = (args: Record<string, unknown>) => args.action === 'channel-off' && typeof args.channel === 'string' && SETTINGS.every((field) => args[field] === undefined)

type Kept = { kind: 'settings'; goals: Record<string, number | null>; whoAnswers: Record<string, string | null>; redBeforeHours?: number; signature?: string | null; signatureOn?: boolean } | { kind: 'channel'; channel: MessageWay; on: boolean }
interface Planned { preview: Record<string, unknown>; body?: Record<string, unknown>; before?: Kept; after?: Kept }

/** What changes in the settings, by the page's own body (PUT /api/messages/settings). */
async function planSettings(a: Args): Promise<Planned | { error: string }> {
  const no = (words: string) => ({ error: `${words.replace(/[.\s]+$/, '')}. Nothing was queued.` })
  const [now, { people }] = await Promise.all([readSettings(), readPeople()])
  const body: Partial<MessageSettingsView> = {}
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  const before: Kept = { kind: 'settings', goals: {}, whoAnswers: {} }, after: Kept = { kind: 'settings', goals: {}, whoAnswers: {} }
  const warnings: string[] = []

  for (const channel of MESSAGE_CHANNELS) {
    const goal = a.goals?.[channel]
    const old = now.goals[channel]
    if (goal === undefined || (goal ?? undefined) === old) continue
    body.goals = { ...(body.goals ?? now.goals) }
    if (goal === null) delete body.goals[channel]
    else body.goals[channel] = goal
    before.goals[channel] = old ?? null; after.goals[channel] = goal
    changes[`reply goal on ${channelName(channel)}`] = { from: hours(old) ?? `none (${DEFAULT_GOAL_HOURS} h)`, to: hours(goal ?? undefined) ?? `none (${DEFAULT_GOAL_HOURS} h)` }
    if (channel === 'AMAZON' && goal !== null && goal > 24) warnings.push('Amazon counts 24 hours for the score of the shop: a longer goal changes nothing there.')
  }
  if (body.goals) warnings.push('The clocks of the chats that wait now are set again.')
  if (a.redBeforeHours !== undefined && a.redBeforeHours !== now.redBeforeHours) {
    body.redBeforeHours = a.redBeforeHours; before.redBeforeHours = now.redBeforeHours; after.redBeforeHours = a.redBeforeHours
    changes['red before the end'] = { from: hours(now.redBeforeHours), to: hours(a.redBeforeHours) }
  }
  const nameOf = (id: string | null) => (id === null ? 'Nobody' : people.find((person) => person.id === id)?.name ?? 'Somebody who left the team')
  for (const { topic, person } of a.whoAnswers ?? []) {
    const found = person.toLowerCase() === 'nobody' ? [null] : people.filter((one) => one.id === person || one.name.toLowerCase() === person.toLowerCase()).map((one) => one.id)
    if (found.length !== 1) return no(`${found.length ? 'More than one person has this name: use the id' : 'This person is not in the team'}. The team: ${people.map((one) => `${one.name} (${one.id})`).join(', ')}`)
    if (after.whoAnswers[topic] !== undefined) return no(`Name ${topicName(topic)} one time only`)
    const old = now.owners.find((row) => row.topic === topic)?.userId ?? null
    if (found[0] === old) continue
    body.owners = [...(body.owners ?? now.owners).filter((row) => row.topic !== topic), ...(found[0] === null ? [] : [{ topic, userId: found[0] }])]
    before.whoAnswers[topic] = old; after.whoAnswers[topic] = found[0]
    changes[`who answers: ${topicName(topic)}`] = { from: nameOf(old), to: nameOf(found[0]) }
  }
  const signature = a.signature === undefined ? undefined : a.signature || null
  if (signature !== undefined && signature !== now.signature) {
    const leak = await leakIn([signature])
    if (leak) return { error: leak }
    const block = signature ? checkMessage({ text: signature, route: 'EMAIL' }).find((issue) => issue.level === 'block') : null
    if (block) return no(`This cannot stand under an e-mail to a buyer. ${block.words}`)
    body.signature = signature; before.signature = now.signature; after.signature = signature
    changes.signature = { from: now.signature, to: signature }
  }
  if (a.signatureOn !== undefined && a.signatureOn !== now.signatureOn) {
    if (a.signatureOn && !(signature === undefined ? now.signature : signature)) return no('There is no signature yet: name its words too')
    body.signatureOn = a.signatureOn; before.signatureOn = now.signatureOn; after.signatureOn = a.signatureOn
    changes['signature under e-mails'] = { from: now.signatureOn ? 'On' : 'Off', to: a.signatureOn ? 'On' : 'Off' }
  }
  const said = Object.keys(changes)
  if (!said.length) return no(SETTINGS.some((field) => a[field] !== undefined) ? 'Nothing is changed: it says so already' : 'Say what changes: goals, redBeforeHours, whoAnswers, signature or signatureOn')
  return {
    body: { ...body, version: now.version }, before, after,
    preview: { action: 'set-message-settings', does: 'settings', summary: `${PAGE}: ${said.join(', ')}. Nothing is sent by this.`, changes, ...(warnings.length ? { warnings } : {}) },
  }
}

async function planOf(a: Args): Promise<Planned | { error: string }> {
  const no = (words: string) => ({ error: `${words.replace(/[.\s]+$/, '')}. Nothing was queued.` })
  if (a.action === 'settings') return a.channel ? no('channel belongs to channel-off and channel-on. A goal of a channel stands in goals') : planSettings(a)
  if (!a.channel) return no(`${a.action} needs the channel: ${MESSAGE_WAYS.join(', ')}`)
  if (SETTINGS.some((field) => a[field] !== undefined)) return no('Switch the channel alone, and change the settings in another request')
  const way = a.channel, name = WAY_NAMES[way]
  const now = (await readWays()).ways.find((one) => one.way === way)
  const head = { action: 'set-message-settings', does: a.action, channel: way }
  if (a.action === 'channel-off') return { preview: { ...head, summary: `Answers from Nexus stop on ${name}. What waits to go becomes a draft again. Chats still come in.`, changes: { 'answers from Nexus go out': { from: now?.isOn ? 'On' : 'Off', to: 'Off' } } } }

  if (now?.isOn) return no(`Answers go out on ${name} already`)
  if (!now) return no(`No account of ${name} is connected in this business`)
  const ask = await readWayAsk(way)
  if (ask.held) return no(`It cannot be switched on now. ${ask.held}`)
  return {
    preview: {
      ...head,
      summary: `Answers from Nexus go out on ${name}: Off → On. From then on words reach buyers there. Only an owner’s approval switches it on.`,
      changes: { 'answers from Nexus go out': { from: 'Off', to: 'On' } },
      startsNow: ask.starts.map((line) => line.words), staysAsItIs: ask.stays.map((line) => line.words), countedAt: ask.readAt,
      warnings: ['Only an owner can approve this.', ...ask.starts.filter((line) => line.tone === 'warning').map((line) => line.words)],
      goesByItself: await aloneStamp(way),
    },
  }
}

async function run(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const planned = await planOf(a)
  if ('error' in planned) return { ok: false, error: planned.error.replace('Nothing was queued.', 'Nothing changed.') }
  const actor = ctx.userId ?? 'claude'
  if (a.action === 'settings') {
    const stale = staleRefusal(ctx.approvedPreview, planned.preview, ['does', 'changes'], 'these settings')
    if (stale) return { ok: false, error: stale }
    await saveSettings(planned.body!, actor)
    if (planned.body!.goals) await resetClocks()
    return { ok: true, data: { changed: Object.keys(planned.preview.changes as object), words: 'It is saved. Nothing was sent.' }, change: { before: planned.before, after: planned.after } }
  }
  const way = a.channel!, name = WAY_NAMES[way]
  if (a.action === 'channel-off') {
    const { back } = await switchWay(way, { on: false }, { actor, isOwner: ctx.isOwner === true })
    return {
      ok: true,
      data: { channel: way, on: false, becameDrafts: back, words: `Answers from Nexus are off on ${name} now. ${back ? `${back === 1 ? 'One message that waited to go is a draft' : `${back} messages that waited to go are drafts`} again.` : 'Nothing waited to go.'} Only an owner can switch it on again.` },
      change: { before: { kind: 'channel', channel: way, on: true } satisfies Kept, after: { kind: 'channel', channel: way, on: false } satisfies Kept },
    }
  }
  // On: a person said yes, that person is an owner, and what goes by itself is still what they read.
  if (!ctx.approvedByPerson || !ctx.approvalId || ctx.approvedPreview == null) return { ok: false, error: 'Nothing changed. A person has to approve this in Nexus first.' }
  if (ctx.isOwner !== true) return { ok: false, error: `Nothing changed. Only an owner can let answers go to buyers. Ask an owner to approve this request, or to switch it on in ${PAGE}.` }
  const stale = staleRefusal(ctx.approvedPreview, planned.preview, ['does', 'channel', 'goesByItself'], `what goes to buyers by itself on ${name}`)
  if (stale) return { ok: false, error: stale }
  const { back } = await switchWay(way, { on: true, readAt: planned.preview.countedAt }, { actor, isOwner: true })
  return {
    ok: true,
    data: { channel: way, on: true, becameDrafts: back, words: `Answers from Nexus go out on ${name} now.${back ? ` ${back === 1 ? 'One message that waited from before is a draft' : `${back} messages that waited from before are drafts`} again: nothing old goes by itself.` : ''}` },
    change: { before: { kind: 'channel', channel: way, on: false } satisfies Kept, after: { kind: 'channel', channel: way, on: true } satisfies Kept },
  }
}

const UNDO: ToolUndo = {
  async current(change: ToolChange) {
    const after = change.after as Kept
    if (after.kind === 'channel') return { kind: 'channel', channel: after.channel, on: !!(await readWays()).ways.find((one) => one.way === after.channel)?.isOn }
    const now = await readSettings()
    return {
      kind: 'settings', goals: Object.fromEntries(Object.keys(after.goals).map((channel) => [channel, now.goals[channel as keyof typeof now.goals] ?? null])),
      whoAnswers: Object.fromEntries(Object.keys(after.whoAnswers).map((topic) => [topic, now.owners.find((row) => row.topic === topic)?.userId ?? null])),
      ...('redBeforeHours' in after ? { redBeforeHours: now.redBeforeHours } : {}), ...('signature' in after ? { signature: now.signature } : {}), ...('signatureOn' in after ? { signatureOn: now.signatureOn } : {}),
    }
  },
  request(change: ToolChange) {
    const before = change.before as Kept
    if (before.kind === 'channel') return { tool: 'set-message-settings', args: { action: before.on ? 'channel-on' : 'channel-off', channel: before.channel } }
    const who = Object.entries(before.whoAnswers).map(([topic, id]) => ({ topic, person: id ?? 'nobody' }))
    const { redBeforeHours, signature, signatureOn } = before
    return {
      tool: 'set-message-settings',
      args: {
        action: 'settings', ...(Object.keys(before.goals).length ? { goals: before.goals } : {}), ...(who.length ? { whoAnswers: who } : {}),
        ...(redBeforeHours !== undefined ? { redBeforeHours } : {}), ...(signature !== undefined ? { signature } : {}), ...(signatureOn !== undefined ? { signatureOn } : {}),
      },
    }
  },
}

const setMessageSettings: AgentTool = {
  name: 'set-message-settings',
  title: 'Change the settings of Messages',
  category: 'comms',
  description:
    'Change Messages › Settings: the reply goal of each channel, when a clock turns red, who answers which topic, and the signature under e-mails of the own shop. '
    + 'channel-off stops the answers from Nexus on one channel: it runs at once and nobody has to approve it. '
    + 'channel-on lets them reach buyers: a person always decides that, and only an owner’s approval switches it on; the preview says everything that starts with it and what stays. Tell the owner these lines before you ask. '
    + 'What waited from before never goes out by itself: it is a draft again. The goals, people and signature wait for an approval too, unless the business said that Claude’s changes need no approval. '
    + 'How long chats are kept, and setting up an account, a person does on the page. Read message-settings first.',
  input: INPUT,
  requires: [F.messagesManage],
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'partial',
  consequencesFor: (args) => (args.action === 'settings' ? { openWorld: false, reversibility: 'full' } : args.action === 'channel-off' ? { openWorld: false } : null),
  maxClaudeTrust: 'ask',
  alwaysPersonFor: personLockOf('set-message-settings'),
  brakeFor: onlyOff,
  undo: UNDO,
  handler: (args) => inWords(async (): Promise<ToolResult> => { const planned = await planOf(args as Args); return 'error' in planned ? { ok: false, error: planned.error } : { ok: true, preview: planned.preview } }),
  execute: (args, ctx) => inWords(() => run(args as Args, ctx)),
}

export const MESSAGE_SETTINGS_TOOLS: AgentTool[] = [messageSettings, setMessageSettings]
