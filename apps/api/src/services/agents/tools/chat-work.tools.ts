/**
 * Messages for Claude — working with the chats: `update-buyer-chats`. It does what a person does with the buttons beside a chat (done, later, who
 * answers, topic, the order it is about, the size the buyer wants), through the same service (messages/thread-store.ts, size-card.ts). Nothing here
 * reaches a buyer.
 *
 * THE LAST WARNING. Nexus warns at an order while its chat says "wants size L" or "wants to cancel"; a chat that is closed takes that warning away and
 * the parcel leaves. So a chat with something open is left out, as the page leaves it out, until the request names it in `takeAlong`; then, and
 * whenever a change takes a warning away, it stands in `askFirst` and a person decides (person-locks.ts, `askedOrders`).
 *
 * THE ORDER OF A CHAT says what may be told to its buyer (leak-check.ts takes its number, street and address for theirs). So `linkAsks` is the one
 * place where a chat gets another order, whatever asked for it: an order that Nexus does not know as one of this buyer always waits for a person.
 *
 * The undo names the change it puts back, never what goes back (undo-record.ts): a request written by hand has no content of its own.
 *
 * A preview and an approval are kept for ever, a chat is not: they hold the id of the chat, the number of the order, the channel and counts, never a
 * name or a word of the buyer.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { channelName, DONE_WORDS, MESSAGE_TOPICS, TOPIC_WORDS, type MessageTopic, type ThreadChange, type ThreadRow } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { readPeople } from '../../messages/people.js'
import { planSizeAnswer, putSizeAnswer, storedSize, type SizeAnswerPlan, type StoredSize } from '../../messages/size-card.js'
import { threadRows } from '../../messages/thread-read.js'
import { chatsAsTheyStand, checkLink, isOrderOfChat, setState, STATE_CHANGE_MAX, undoState } from '../../messages/thread-store.js'
import { businessPlace, dayAndHour, isDay, startOf } from '../../numbers/period.js'
import type { AskedOrder } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult, ToolUndo } from '../tool-types.js'
import { inWords } from './message-refusal.js'
import { MESSAGE_SETTINGS_TOOLS } from './message-settings.tools.js'
import { SAVED_ANSWER_TOOLS } from './saved-answer.tools.js'
import { staleRefusal } from './stale-preview.js'
import { recordedUndo } from './undo-record.js'

const ID = z.string().trim().min(1).max(64)
const ACTIONS = ['done', 'nothing-to-do', 'open', 'later', 'assign', 'topic', 'link-order', 'size', 'read', 'unread', 'put-back'] as const
type Action = (typeof ACTIONS)[number]
const WANTS = { 'other-size': 'OTHER', 'right-size': 'RIGHT', 'not-about-size': 'UNCLEAR' } as const
/** Detail lines of a preview; the counts say the rest. */
const SHOWN = 20

const WHEN = z.string().max(40).nullable()
/** What a change here can change on one chat, as the store writes it (thread-store.ts, UNDO_FIELDS), and the two that have their own door. Read from a recorded change only. */
const FACTS = z.object({
  state: z.string().max(20).optional(), doneAt: WHEN.optional(), doneBy: z.string().max(64).nullable().optional(), doneAs: z.string().max(20).nullable().optional(), snoozedUntil: WHEN.optional(),
  assignedToUserId: z.string().max(64).nullable().optional(), topic: z.string().max(20).nullable().optional(), topicBy: z.string().max(20).nullable().optional(), unread: z.number().int().min(0).optional(),
  orderId: z.string().max(64).nullable().optional(),
  size: z.object({ kind: z.enum(['RIGHT', 'OTHER', 'QUESTION', 'UNCLEAR']), size: z.string().max(40).nullable().optional(), by: z.enum(['RULE', 'AI', 'PERSON']), readBy: z.string().max(40).nullable().optional(), messageId: z.string().max(64).optional(), gone: z.boolean().optional() }).nullable().optional(),
  lastInAt: WHEN.optional(),
})
type Facts = z.infer<typeof FACTS>
const RECORDED = z.object({ chats: z.array(FACTS.extend({ chatId: ID })).min(1).max(STATE_CHANGE_MAX) })
type Recorded = z.infer<typeof RECORDED>

const INPUT = z.object({
  action: z.enum(ACTIONS).describe('done · nothing-to-do (no answer is needed) · open (back to "To answer", also a chat that sleeps) · later (with until) · assign (with person) · topic (with topic) · link-order (one chat, with orderId) · size (one chat, with wants) · read · unread · put-back (only undo-change writes it)'),
  chatIds: z.array(ID).min(1).max(STATE_CHANGE_MAX).describe('the chats, by the chatId of buyer-chats; link-order and size take one'),
  takeAlong: z.array(ID).min(1).max(STATE_CHANGE_MAX).optional().describe('done, nothing-to-do: those of chatIds that the preview left out because something is still open there (another size, a cancel, a message that did not go out). Only when the person said so after they read the reason; a person then decides the request'),
  until: z.string().trim().min(10).max(40).optional().describe('later: the day (2026-12-31 = 09:00 that day, on the clock of the business) or the moment (2026-12-31T14:00:00Z), at most 90 days ahead'),
  person: z.string().trim().min(1).max(120).optional().describe('assign: who answers, by the id or the name in message-settings (people), or "nobody"'),
  topic: z.enum(MESSAGE_TOPICS).nullable().optional().describe('topic: what the chat is about; null takes the topic away'),
  orderId: z.string().trim().min(1).max(64).nullable().optional().describe('link-order: the order, by its Nexus id or its number on the channel; null takes the link away'),
  wants: z.enum(['other-size', 'right-size', 'not-about-size']).optional().describe('size: what the buyer said about the size'),
  size: z.string().trim().min(1).max(40).optional().describe('size with other-size: the size they want, as the product names it (43, XL); leave it out when they did not say which'),
  changeId: ID.optional().describe('put-back only: the change that undo-change puts back; a call by hand does not run'),
})
type Args = z.infer<typeof INPUT>

const iso = (value: unknown): unknown => (value instanceof Date ? value.toISOString() : value)
type Stand = Awaited<ReturnType<typeof chatsAsTheyStand>>[number]
/** These fields of a chat as they stand, for the record of a change: only what the change wrote. */
const factsOf = (stand: Stand, fields: readonly string[]): Facts => Object.fromEntries(fields.map((field) => [field, field === 'size' ? storedSize(stand.sizeAnswer) : iso(stand[field as keyof Stand])])) as Facts
const plain = (value: unknown): string => JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)) : value ?? null)
/** Does this chat still stand as the change left it? The time of the newest message is no part of the question: a new message moves the state itself. */
const standsAs = (stand: Stand | undefined, is: Facts): boolean => !!stand && Object.keys(is).filter((field) => field !== 'lastInAt').every((field) => plain(factsOf(stand, [field])[field as keyof Facts]) === plain(is[field as keyof Facts]))

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const nameOf = (row: ThreadRow) => row.order?.number ?? `chat ${row.id}`
const stateWords = (row: ThreadRow): string => (row.deleted ? 'Deleted' : row.snoozedUntil ? 'Later' : row.state === 'TO_ANSWER' ? 'To answer' : row.state === 'WAITING' ? 'Waiting for the buyer' : row.doneAs === 'NOTHING_TO_DO' ? `Done: ${DONE_WORDS.NOTHING_TO_DO.toLowerCase()}` : 'Done')
/** "To answer (3), Done (1)"; one kind alone stands without a number. */
function counted(words: readonly string[]): string {
  const kinds = [...new Set(words)].map((word) => [word, words.filter((other) => other === word).length] as const).sort((a, b) => b[1] - a[1])
  return kinds.length === 1 ? kinds[0][0] : kinds.map(([word, n]) => `${word} (${n})`).join(', ')
}
const topicWords = (topic: string | null | undefined) => (topic && topic in TOPIC_WORDS ? TOPIC_WORDS[topic as MessageTopic].words : 'No topic')
const sizeWords = (answer: StoredSize | null | undefined): string => (!answer || answer.gone || answer.kind === 'UNCLEAR' ? 'Nothing about a size' : answer.kind === 'RIGHT' ? 'The size is right' : answer.size ? `Size ${answer.size}` : 'Another size')

type Work =
  | { kind: 'state'; change: ThreadChange }
  | { kind: 'link'; orderId: string | null }
  | { kind: 'size'; plan: SizeAnswerPlan }
  | { kind: 'back'; back: Map<string, Back> }
/** One chat of a recorded change: what stood there before it, and how it left it. */
interface Back { was: Facts; is: Facts }
interface Planned { work: Work; goes: string[]; skipped: { chatId: string; order: string | null; why: string }[]; preview: Record<string, unknown> }
/** What one action means for one chat: nothing to change (why), or a warning that it would take away. */
interface Look { same?: string | null; takesAway?: string | null }

async function readMoment(until: string | undefined): Promise<{ at: Date; words: string } | { error: string }> {
  if (!until) return { error: 'later needs until: the day or the moment the chats come back.' }
  const { timeZone } = await businessPlace()
  let at = new Date(until)
  if (isDay(until)) {
    at = new Date(startOf(until, timeZone).getTime() + 9 * 3_600_000)
    // The clock was changed that night: still 09:00 on the wall.
    at = new Date(at.getTime() + (9 - dayAndHour(at, timeZone).hour) * 3_600_000)
  }
  if (Number.isNaN(at.getTime())) return { error: 'until is no day and no moment: write 2026-12-31 or 2026-12-31T14:00:00Z.' }
  if (at <= new Date() || at.getTime() > Date.now() + 90 * 86_400_000) return { error: 'Choose a time in the next 90 days.' }
  return { at, words: `${new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at)} (${timeZone})` }
}

async function readPerson(person: string | undefined): Promise<{ id: string | null; words: string } | { error: string }> {
  if (!person) return { error: 'assign needs person: an id or a name of message-settings (people), or "nobody".' }
  if (person.toLowerCase() === 'nobody') return { id: null, words: 'Nobody' }
  const { people } = await readPeople()
  const found = people.filter((one) => one.id === person || one.name.toLowerCase() === person.toLowerCase())
  if (found.length === 1) return { id: found[0].id, words: found[0].name }
  return { error: `${found.length ? 'More than one person has this name: use the id' : 'This person is not in the team'}. The team: ${people.map((one) => `${one.name} (${one.id})`).join(', ')}.` }
}

/** The chats of a recorded change of this tool, in this business: what a put-back works with, at the ask and at the run. */
async function readBack(a: Args, approvalId: string | undefined): Promise<{ back: Map<string, Back> } | { error: string }> {
  const recorded = await recordedUndo('update-buyer-chats', a.changeId, approvalId)
  if ('error' in recorded) return recorded
  const [before, after] = [RECORDED.safeParse(recorded.change.before), RECORDED.safeParse(recorded.change.after)]
  if (!before.success || !after.success) return { error: 'This change does not say what it changed' }
  const back = backOf(before.data, after.data)
  const asked = new Set(a.chatIds)
  return asked.size === back.size && [...back.keys()].every((id) => asked.has(id)) ? { back } : { error: 'This change is about other chats' }
}
function backOf(before: Recorded, after: Recorded): Map<string, Back> {
  const is = new Map(after.chats.map(({ chatId, ...facts }) => [chatId, facts]))
  return new Map(before.chats.flatMap(({ chatId, ...was }) => (is.has(chatId) ? [[chatId, { was, is: is.get(chatId)! }] as const] : [])))
}

const STRANGER = 'Nexus does not know this order as one of the buyer of this chat: look whose it is'
/**
 * THE ONE PLACE where a chat gets another order, or none. `why`: a person must look first, because nothing shows that the order is this buyer's, or
 * because the order it leaves loses its warning. Refuses an order of another channel (thread-store.ts, `checkLink`).
 */
async function linkAsks(row: ThreadRow, orderId: string | null): Promise<{ why: string | null; joins: boolean }> {
  const { joins } = await checkLink(prisma, row, orderId)
  const known = orderId === null || await isOrderOfChat(row.id, orderId)
  return { why: known ? (row.order ? row.waits ?? null : null) : STRANGER, joins: !!joins }
}

/** What the request means now, and what a person reads before a yes. Reads only. `approvalId`: the request exists already (its check, its run). */
async function planOf(a: Args, approvalId?: string): Promise<Planned | { error: string }> {
  const ids = [...new Set(a.chatIds)]
  const nothing = (words: string) => ({ error: `${words.replace(/[.\s]+$/, '')}. Nothing was queued.` })
  if (a.action !== 'put-back' && a.changeId) return nothing('changeId belongs to put-back, and undo-change writes it')
  if (['link-order', 'size'].includes(a.action) && ids.length !== 1) return nothing(`${a.action} takes one chat at a time`)
  const strays = (a.takeAlong ?? []).filter((id) => !ids.includes(id))
  if (strays.length) return nothing(`takeAlong names only ids of chatIds: ${strays.slice(0, 5).join(', ')}`)

  const [rows, stands] = await Promise.all([threadRows(ids), chatsAsTheyStand(ids)])
  const standOf = new Map(stands.map((stand) => [stand.id, stand]))
  const say: { to: string; what: string; field: string; from: (row: ThreadRow) => string; look: (row: ThreadRow) => Look; /** The order the chat has after it; undefined = this change is not about its order. */ order: (row: ThreadRow) => string | null | undefined; done: (n: string) => string } = { to: '', what: '', field: 'state', from: stateWords, look: () => ({}), order: () => undefined, done: (n) => n }
  const warnings: string[] = []
  let work: Work
  let extra: Record<string, unknown> = {}

  switch (a.action) {
    case 'done': case 'nothing-to-do': {
      work = { kind: 'state', change: { change: a.action === 'done' ? 'done' : 'nothing' } }
      Object.assign(say, { to: a.action === 'done' ? 'Done' : 'Done: nothing to do', done: (n: string) => `${n}: marked as ${a.action === 'done' ? 'done' : '"nothing to do"'}`, look: (row: ThreadRow): Look => ({ same: row.state === 'DONE' ? 'It is done already.' : null, takesAway: row.waits }) })
      break
    }
    case 'open':
      work = { kind: 'state', change: { change: 'open' } }
      Object.assign(say, { to: 'To answer', done: (n: string) => `${n}: back in "To answer"`, look: (row: ThreadRow): Look => ({ same: row.state === 'TO_ANSWER' && !row.snoozedUntil ? 'It stands in "To answer" already.' : null }) })
      break
    case 'later': {
      const until = await readMoment(a.until)
      if ('error' in until) return nothing(until.error)
      work = { kind: 'state', change: { change: 'snooze', until: until.at.toISOString() } }
      Object.assign(say, { to: until.words, field: 'comes back', from: (row: ThreadRow) => (row.snoozedUntil ? 'Another time' : stateWords(row)), done: (n: string) => `${n}: put off until ${until.words}. When the buyer writes, the chat is back at once`, look: (row: ThreadRow): Look => ({ same: row.snoozedUntil === until.at.toISOString() ? 'It comes back then already.' : row.state === 'DONE' ? 'It is done: open it first.' : null }) })
      const late = rows.filter((row) => row.clock && Date.parse(row.clock.answerBy) < until.at.getTime()).length
      if (late) warnings.push(`${late === 1 ? 'One buyer has' : `${late} buyers have`} to be answered before that time: the answer would be late.`)
      break
    }
    case 'assign': {
      const person = await readPerson(a.person)
      if ('error' in person) return nothing(person.error)
      work = { kind: 'state', change: { change: 'assign', userId: person.id } }
      Object.assign(say, { to: person.words, field: 'who answers', from: (row: ThreadRow) => row.assignedTo?.name ?? 'Nobody', done: (n: string) => `${n}: ${person.id ? `${person.words} answers` : 'nobody is named'}`, look: (row: ThreadRow): Look => ({ same: (row.assignedTo?.id ?? null) === person.id ? 'It is so already.' : null }) })
      break
    }
    case 'topic': {
      if (a.topic === undefined) return nothing(`topic needs a topic (${MESSAGE_TOPICS.join(', ')}) or null`)
      const topic = a.topic
      work = { kind: 'state', change: { change: 'topic', topic } }
      Object.assign(say, { to: topicWords(topic), field: 'topic', from: (row: ThreadRow) => topicWords(row.topic), done: (n: string) => `${n}: topic "${topicWords(topic)}"`, look: (row: ThreadRow): Look => ({ same: row.topic === topic ? 'It has this topic already.' : null, takesAway: row.topic === 'CANCEL' && row.state === 'TO_ANSWER' ? TOPIC_WORDS.CANCEL.words : null }) })
      break
    }
    case 'read': case 'unread': {
      const read = a.action === 'read'
      work = { kind: 'state', change: { change: a.action } }
      Object.assign(say, { to: read ? 'Read' : 'New', field: 'mark', from: (row: ThreadRow) => (row.unread ? 'New' : 'Read'), done: (n: string) => `${n}: marked as ${read ? 'read' : 'new'}`, look: (row: ThreadRow): Look => ({ same: !row.unread === read ? `It is ${read ? 'read' : 'new'} already.` : null }) })
      break
    }
    case 'link-order': {
      if (a.orderId === undefined) return nothing('link-order needs orderId, or null to take the link away')
      const row = rows[0]
      if (!row) return nothing('This chat is not here')
      const found = a.orderId === null ? [] : await prisma.order.findMany({ where: { deletedAt: null, channel: row.channel as never, OR: [{ id: a.orderId }, { channelOrderId: a.orderId }] }, take: 2, select: { id: true, channelOrderId: true, marketplace: true, channel: true } })
      if (a.orderId !== null && found.length !== 1) return nothing(found.length ? 'More than one order has this number: use its Nexus id' : `${channelName(row.channel)} has no such order here: the chat and the order must be of one channel`)
      const order = found[0] ?? null
      work = { kind: 'link', orderId: order?.id ?? null }
      Object.assign(say, { to: order?.channelOrderId ?? 'No order', field: 'order', from: (one: ThreadRow) => one.order?.number ?? 'No order', done: (n: string) => (order ? `${n}: it is about order ${order.channelOrderId}` : `${n}: it is about no order any more`), order: () => order?.id ?? null, look: (one: ThreadRow): Look => ({ same: (one.order?.id ?? null) === (order?.id ?? null) ? 'It is so already.' : null }) })
      extra = order ? { order: { id: order.id, channelOrderId: order.channelOrderId, channel: String(order.channel), marketplace: order.marketplace } } : {}
      break
    }
    case 'size': {
      if (!a.wants) return nothing('size needs wants: other-size, right-size or not-about-size')
      if (a.size && a.wants !== 'other-size') return nothing('Name a size only with other-size')
      if (!rows[0]) return nothing('This chat is not here')
      const plan = await planSizeAnswer(ids[0], { kind: WANTS[a.wants], size: a.size })
      work = { kind: 'size', plan }
      const wished = plan.was?.kind === 'OTHER' && !plan.was.gone
      Object.assign(say, { to: sizeWords(plan.answer), field: 'what the buyer wants', from: () => sizeWords(plan.was), done: (n: string) => `${n}: the buyer wants: ${sizeWords(plan.answer).toLowerCase()}`, look: (row: ThreadRow): Look => ({ same: sizeWords(plan.was) === sizeWords(plan.answer) && plan.was?.by === 'PERSON' ? 'It says so already.' : null, takesAway: wished && plan.answer.kind !== 'OTHER' && row.state === 'TO_ANSWER' ? sizeWords(plan.was) === 'Another size' ? 'Wants another size' : `Wants size ${plan.was!.size}` : null }) })
      extra = { note: 'It changes the card beside the chat and the warning at the parcel. The order keeps its size: change-order-size changes that.' }
      break
    }
    default: {
      const read = await readBack(a, approvalId)
      if ('error' in read) return nothing(read.error)
      const { back } = read
      work = { kind: 'back', back }
      // Judged by what stands in the chat now. Its order is judged below, where every change of an order is.
      const closes = (row: ThreadRow, was: Facts) => (!!was.state && was.state !== 'TO_ANSWER' && row.state !== was.state) || ('topic' in was && row.topic === 'CANCEL' && was.topic !== 'CANCEL')
        || ('size' in was && was.size?.kind !== 'OTHER' && storedSize(standOf.get(row.id)?.sizeAnswer)?.kind === 'OTHER')
      Object.assign(say, { to: 'As before the change', field: 'the chats', from: () => 'As the change left them', done: (n: string) => `${n}: as before the change`, order: (row: ThreadRow) => { const { was } = back.get(row.id)!; return 'orderId' in was ? was.orderId ?? null : undefined }, look: (row: ThreadRow): Look => {
        const one = back.get(row.id)!
        return { same: standsAs(standOf.get(row.id), one.is) ? null : 'The buyer wrote, or somebody changed it since. It stays as it is.', takesAway: closes(row, one.was) ? row.waits : null }
      } })
    }
  }

  const here = new Map(rows.map((row) => [row.id, row]))
  const named = new Set(a.takeAlong ?? [])
  const goes: ThreadRow[] = []
  const skipped: Planned['skipped'] = []
  const askFirst: AskedOrder[] = [], leftOut: AskedOrder[] = []
  // One chat was picked by hand; of many, one with something open is left out until it is named.
  const picks = a.action === 'done' || a.action === 'nothing-to-do'
  for (const id of ids) {
    const row = here.get(id)
    const look = !row ? { same: 'This chat is not here.' } : row.deleted ? { same: 'It is deleted.' } : say.look(row)
    if (!row || look.same) { skipped.push({ chatId: id, order: row?.order?.number ?? null, why: look.same! }); continue }
    const order = say.order(row)
    const link = order === undefined || order === (row.order?.id ?? null) ? null : await linkAsks(row, order)
    if (link?.joins) warnings.push('Nexus started a chat of its own for this order. It becomes a part of this one, and an undo cannot part them again.')
    const why = link?.why ?? ('takesAway' in look ? look.takesAway : null)
    const asked: AskedOrder | null = why ? { orderId: row.order?.id ?? id, order: nameOf(row), why } : null
    if (asked && picks && !named.has(id)) { leftOut.push(asked); skipped.push({ chatId: id, order: row.order?.number ?? null, why: `${asked.why}. A person must look first.` }); continue }
    if (asked) askFirst.push(asked)
    goes.push(row)
  }
  const open = leftOut.length ? `${plural(leftOut.length, 'chat stays', 'chats stay')} as ${leftOut.length === 1 ? 'it is' : 'they are'}, because something is open there` : ''
  if (!goes.length) {
    const why = skipped.slice(0, 5).map((one) => `${one.order ?? one.chatId}: ${one.why}`).join(' ')
    return nothing(`${why}${skipped.length > 5 ? ` And ${skipped.length - 5} more` : ''}${leftOut.length ? ' Tell the person the reason; name the chat in takeAlong only when they say so' : ''}`)
  }
  if (picks) {
    const unanswered = goes.filter((row) => row.state === 'TO_ANSWER' && row.lastFrom === 'BUYER').length
    if (unanswered && a.action === 'done') warnings.push(`${unanswered === 1 ? 'One of these buyers wrote last and got no answer' : `${unanswered} of these buyers wrote last and got no answer`}. The chat is closed without one.`)
  }
  const one = goes.length === 1 ? goes[0] : null
  const who = one ? (one.order ? `The chat of order ${one.order.number} (${channelName(one.channel)})` : `One chat (${channelName(one.channel)})`) : `${goes.length} chats`
  const channels = [...new Set(goes.map((row) => row.channel))]
  return {
    work, goes: goes.map((row) => row.id), skipped,
    preview: {
      action: 'update-buyer-chats', does: a.action, to: say.to,
      summary: `${say.done(who)}.${open ? ` ${open}.` : ''} Nothing goes to a buyer.`,
      changes: { [say.field]: { from: counted(goes.map(say.from)), to: say.to } },
      ...(one?.order && !extra.order ? { order: { id: one.order.id, channelOrderId: one.order.number, channel: one.channel, marketplace: one.marketplace } } : {}), ...extra,
      channel: channels.length === 1 ? channels[0] : null,
      chats: goes.slice(0, SHOWN).map((row) => ({ chatId: row.id, order: row.order?.number ?? null, channel: channelName(row.channel), market: row.market, now: stateWords(row), topic: row.topic })),
      totals: { chats: goes.length, ...(leftOut.length ? { chatsLeftOut: leftOut.length } : {}), ...(skipped.length > leftOut.length ? { chatsNotChanged: skipped.length - leftOut.length } : {}) },
      ...(askFirst.length ? { askFirst } : {}), ...(leftOut.length ? { leftOut: leftOut.slice(0, SHOWN) } : {}),
      ...(skipped.length ? { notChanged: skipped.slice(0, SHOWN) } : {}), ...(warnings.length ? { warnings } : {}),
      // For the run: exactly these chats, each as long as its buyer did not write again.
      goes: goes.map((row) => row.id), seen: Object.fromEntries(goes.map((row) => [row.id, iso(standOf.get(row.id)?.lastInAt ?? null)])),
    },
  }
}

/** Does the change hang on what the buyer said last? Then a chat where they wrote since stays as it is. */
const HANGS_ON_THE_LAST_WORDS: readonly Action[] = ['done', 'nothing-to-do', 'later', 'read']

async function run(args: Args, ctx: ToolContext): Promise<ToolResult> {
  // Without an approval there is no tie to the change: '' is the id of none.
  const planned = await planOf(args, ctx.approvalId ?? '')
  if ('error' in planned) return { ok: false, error: planned.error.replace('Nothing was queued.', 'Nothing changed.') }
  const stale = staleRefusal(ctx.approvedPreview, planned.preview, ['does', 'to'], 'what was asked for')
  if (stale) return { ok: false, error: stale }
  const approved = (ctx.approvedPreview ?? planned.preview) as { goes?: string[]; seen?: Record<string, string | null> }
  const ids = planned.goes.filter((id) => !approved.goes || approved.goes.includes(id))
  const skipped = planned.skipped.filter((one) => !approved.goes || approved.goes.includes(one.chatId)).map(({ chatId, why }) => ({ chatId, why }))
  const actor = ctx.userId ?? 'claude'
  const before = new Map((await chatsAsTheyStand(ids)).map((stand) => [stand.id, stand]))
  const done: string[] = []
  const fieldsOf = new Map<string, string[]>()
  const note = (id: string, fields: string[]) => { done.push(id); fieldsOf.set(id, fields) }

  if (ids.length && planned.work.kind === 'back') {
    for (const [chatId, { was, is }] of [...planned.work.back].filter(([id]) => ids.includes(id))) {
      const { orderId, size, lastInAt, ...state } = was
      const fields = Object.keys(was).filter((field) => field !== 'lastInAt')
      if ('orderId' in was) await setState([chatId], { change: 'link', orderId: orderId ?? null }, actor)
      if ('size' in was && is.size?.messageId) await putSizeAnswer(chatId, is.size.messageId, size ?? null)
      if (Object.keys(state).length) await undoState([{ id: chatId, fields: { ...state, lastInAt: lastInAt ?? null } }])
      note(chatId, fields)
    }
  } else if (ids.length && planned.work.kind === 'size') {
    if (approved.seen && approved.seen[ids[0]] !== iso(before.get(ids[0])?.lastInAt ?? null)) return { ok: false, error: 'Nothing changed. The buyer wrote again. Read it, then say what they want.' }
    await putSizeAnswer(ids[0], planned.work.plan.messageId, planned.work.plan.answer)
    note(ids[0], ['size'])
  } else if (ids.length) {
    const seen = HANGS_ON_THE_LAST_WORDS.includes(args.action) && approved.seen ? new Map(Object.entries(approved.seen)) : undefined
    const change: ThreadChange = planned.work.kind === 'link' ? { change: 'link', orderId: planned.work.orderId } : (planned.work as { change: ThreadChange }).change
    const answer = await setState(ids, change, actor, new Date(), seen)
    for (const id of answer.done) note(id, change.change === 'link' ? ['orderId'] : Object.keys(answer.undo?.items.find((item) => item.id === id)?.fields ?? {}).filter((field) => field !== 'lastInAt'))
    skipped.push(...answer.skipped.map(({ id, words }) => ({ chatId: id, why: words })))
  }
  if (!done.length) return { ok: false, error: `Nothing changed. ${skipped.slice(0, 5).map((one) => `${one.chatId}: ${one.why}`).join(' ')}`.trim() }
  const after = new Map((await chatsAsTheyStand(done)).map((stand) => [stand.id, stand]))
  const record = (stands: Map<string, Stand>) => ({ chats: done.flatMap((chatId) => { const stand = stands.get(chatId); return stand ? [{ chatId, ...factsOf(stand, [...fieldsOf.get(chatId)!, 'lastInAt']) }] : [] }) })
  return {
    ok: true,
    data: { changed: done.length, chatIds: done, ...(skipped.length ? { notChanged: skipped.slice(0, SHOWN) } : {}), words: `${plural(done.length, 'chat')} changed.${skipped.length ? ` ${plural(skipped.length, 'chat stays', 'chats stay')} as before.` : ''} Nothing went to a buyer.` },
    change: { before: record(before), after: record(after) },
  }
}

const UNDO: ToolUndo = {
  /**
   * Many chats, each with a life of its own: while one of them still stands as the change left it, the undo goes on, and the chats where a buyer
   * wrote or somebody changed something since are left as they are (put-back looks at each one). Only when none stands so is it refused.
   */
  async current(change: ToolChange) {
    const { chats } = change.after as Recorded
    const now = new Map((await chatsAsTheyStand(chats.map((chat) => chat.chatId))).map((stand) => [stand.id, stand]))
    if (chats.some(({ chatId, ...is }) => standsAs(now.get(chatId), is))) return change.after
    return { chats: chats.map(({ chatId, ...is }) => { const stand = now.get(chatId); return stand ? { chatId, ...factsOf(stand, Object.keys(is)) } : { chatId } }) }
  },
  request(change: ToolChange) {
    const chatIds = [...backOf(change.before as Recorded, change.after as Recorded).keys()]
    return chatIds.length ? { tool: 'update-buyer-chats', args: { action: 'put-back', chatIds, ...(change.id ? { changeId: change.id } : {}) } } : { refusal: 'This change does not name its chats.' }
  },
}

const updateBuyerChats: AgentTool = {
  name: 'update-buyer-chats',
  title: 'Sort the chats with buyers',
  category: 'comms',
  description:
    'Do with up to 100 chats of Messages what a person does with the buttons beside a chat, on every channel: mark them done or "nothing to do", open them again, put them off to a day, '
    + 'say who answers, set the topic, link one chat to its order, or note which size a buyer wants. Nothing goes to a buyer and no order changes (another size: change-order-size). '
    + 'A chat where something is open (the buyer wants another size or a cancel, or our message did not go out) is not closed: it is left out with the reason; takeAlong takes it along, and then a person decides. '
    + 'So it is with every change that takes such a warning away, and with an order that Nexus does not know as one of this buyer. '
    + 'Otherwise a person approves it, unless the business lets Claude run it by its rule. A chat where the buyer writes before it runs stays as it is. '
    + 'Take the ids from buyer-chats; undo-change puts everything back.',
  input: INPUT,
  // The page's own door for these buttons (POST /api/messages/threads/state).
  requires: [F.messagesSend],
  riskTier: 'low',
  readOnly: false,
  requiresApprovalDefault: true,
  openWorld: false,
  // A chat that Nexus started for an order and that a link joined into this one cannot be parted again.
  reversibility: 'partial',
  consequencesFor: (args) => (args.action === 'link-order' ? null : { reversibility: 'full' }),
  maxClaudeTrust: 'auto',
  limits: z.object({ maxChats: z.coerce.number().int().min(0).max(STATE_CHANGE_MAX).default(STATE_CHANGE_MAX).describe('the most chats one change may touch without a person') }),
  withinLimits(preview, limits) {
    const chats = (preview as { totals?: { chats?: number } } | null)?.totals?.chats
    if (typeof chats !== 'number') return 'there is no preview of this change to check'
    return chats > (limits.maxChats as number) ? `it changes ${chats} chats, more than the ${limits.maxChats} you allow without a person` : null
  },
  // "The size is right" can let a parcel go; what adds a warning, and everything that only sorts, goes on.
  afterOutsideWords: (args) => args.action === 'size' && args.wants !== 'other-size',
  undo: UNDO,
  handler: (args, ctx) => inWords(async () => { const planned = await planOf(args as Args, ctx.approvalId); return 'error' in planned ? { ok: false, error: planned.error } : { ok: true, preview: planned.preview } }),
  execute: (args, ctx) => inWords(() => run(args as Args, ctx)),
}

export const CHAT_WORK_TOOLS: AgentTool[] = [updateBuyerChats, ...SAVED_ANSWER_TOOLS, ...MESSAGE_SETTINGS_TOOLS]
