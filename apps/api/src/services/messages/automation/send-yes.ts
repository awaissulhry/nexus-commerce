/**
 * Messages › Automatic — "Sends by itself": what an owner reads before the yes, and the yes.
 *
 * The window shows each message with the LAST DRAFTS it really wrote, in the buyer's language and in English, and what people did with them: sent
 * as they were, changed, stopped. Only what was read can be ticked: a message without a draft in the last 30 days has none to read, and one that
 * changed since the window opened is refused. The yes is per message and counts from its moment: orders that came in before stay drafts.
 */
import type { Prisma } from '@prisma/client'
import { channelName, type SendAsk, type SendAskDraft, type SendAskKind } from '@nexus/shared/messages'
import { languageName } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import { readSwitches, routeState } from '../message-ways.js'
import { refuse } from '../refusal.js'
import { marketOf, shownName } from '../thread-rules.js'
import { shortName } from './compose.js'
import { linesOf } from './facts.js'
import { DAILY_MOST, DAY_FROM, DAY_TO, dayHours, REFUSALS_A_DAY, sendHeld } from './locks.js'
import { hashOf } from './rule-text.js'
import { holdSettings, readRules, readState, writeStateIn, type AutomationState, type EngineRule } from './rule-store.js'
import type { MessageRoute } from '@nexus/shared/messages'

type Tx = Prisma.TransactionClient
const DAY = 86_400_000
const SHOWN = 5
const ASK_LIVES_MS = 60 * 60_000
/** The way a FIRST message takes on a channel a rule can be ticked for. Etsy has none. */
const FIRST_WAY: Record<string, MessageRoute> = { AMAZON: 'AMAZON', EBAY: 'EBAY', SHOPIFY: 'EMAIL' }

/** The message as it stands: its settings and all its words. Another stamp = not what the owner read. */
export const stampOf = (rule: Pick<EngineRule, 'id' | 'version' | 'texts'>): string =>
  hashOf(`${rule.id}|${rule.version}|${JSON.stringify([...rule.texts].map((t) => [t.level, t.targetId, t.never, Object.entries(t.texts).map(([l, v]) => [l, v?.text ?? '']).sort()]).sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`)))}`)

const PRODUCT = { select: { id: true, sku: true, name: true, parentId: true, familyId: true, productType: true, categoryAttributes: true, variantAttributes: true, parent: { select: { id: true, name: true, familyId: true, productType: true } } } } as const
const RUN = {
  id: true, state: true, reason: true, orderItemId: true, createdAt: true,
  messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, bodyEn: true, language: true, status: true, savedByUserId: true, sentByUserId: true, createdAt: true } },
  order: { select: { channel: true, marketplace: true, customerName: true, items: { select: { id: true, sku: true, quantity: true, productId: true, ebayMetadata: true, product: PRODUCT } } } },
} satisfies Prisma.MessageRuleRunSelect
type Row = Prisma.MessageRuleRunGetPayload<{ select: typeof RUN }>

function draftOf(run: Row): SendAskDraft | null {
  const message = run.messages[0]
  if (!message) return null
  const lines = linesOf(run.order.items as never)
  const line = lines.find((l) => l.itemId === run.orderItemId) ?? lines[0]
  const sent = message.status === 'SENT'
  const end: Pick<SendAskDraft, 'end' | 'tone'> = !sent ? { end: message.status === 'FAILED' ? 'The channel refused it' : message.status === 'DRAFT' ? 'Waits for a person' : 'Did not go out', tone: message.status === 'FAILED' ? 'danger' : 'neutral' }
    : message.savedByUserId ? { end: 'A person changed it, then sent it', tone: 'warning' } : { end: message.sentByUserId ? 'A person sent it as it is' : 'It went by itself', tone: 'success' }
  return {
    id: run.id, buyer: shownName(run.order.customerName) ?? 'Buyer', channel: run.order.channel, marketplace: marketOf(run.order.marketplace), product: line ? [shortName(line.name), line.size].filter(Boolean).join(' · ') : null,
    language: languageName(message.language), text: message.body, textEn: message.bodyEn, at: message.createdAt.toISOString(), ...end,
  }
}
/** Drafts of these messages that a person changed or stopped since this moment: what the owner read then is not what they did with it now. */
export async function correctedSince(ruleIds: readonly string[], since: Date): Promise<{ name: string; count: number }[]> {
  const rows = await prisma.messageRuleRun.findMany({
    where: { ruleId: { in: [...ruleIds] }, OR: [{ state: 'SKIPPED', reason: 'STOPPED', updatedAt: { gte: since } }, { messages: { some: { savedByUserId: { not: null }, OR: [{ sentAt: { gte: since } }, { status: 'DRAFT', updatedAt: { gte: since } }] } } }] }, take: 500, select: { rule: { select: { name: true } } },
  })
  const names = new Map<string, number>()
  for (const { rule } of rows) if (rule) names.set(rule.name, (names.get(rule.name) ?? 0) + 1)
  return [...names].map(([name, count]) => ({ name, count }))
}
const clock = (hour: number) => `${hour}:00`

export async function readSendAsk(now = new Date()): Promise<SendAsk> {
  const since = new Date(now.getTime() - 30 * DAY)
  const [rules, state, switches, waiting] = await Promise.all([readRules(), readState(), readSwitches(), prisma.messageRuleRun.count({ where: { state: 'DRAFT' } })])
  const kinds = await Promise.all(rules.filter((rule) => rule.isOn && rule.version > 0).map(async (rule): Promise<SendAskKind> => {
    // Only drafts of the message as it stands now: after a change the owner reads new ones first.
    const last = await prisma.auditLog.findFirst({ where: { entityType: 'MessageRule', entityId: rule.id, action: { in: ['message-rule.create', 'message-rule.save', 'message-rule.text'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { createdAt: true } })
    const from = new Date(Math.max(since.getTime(), last?.createdAt.getTime() ?? 0))
    const made = { ruleId: rule.id, messages: { some: { deletedAt: null, createdAt: { gte: from } } } }
    const [runs, week, sent, changed, stopped] = await Promise.all([
      prisma.messageRuleRun.findMany({ where: made, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: SHOWN, select: RUN }),
      prisma.messageRuleRun.count({ where: { ruleId: rule.id, createdAt: { gte: new Date(now.getTime() - 7 * DAY) }, plannedFor: { not: null } } }),
      prisma.messageRuleRun.count({ where: { ruleId: rule.id, messages: { some: { status: 'SENT', savedByUserId: null, sentAt: { gte: since } } } } }),
      prisma.messageRuleRun.count({ where: { ruleId: rule.id, messages: { some: { status: 'SENT', savedByUserId: { not: null }, sentAt: { gte: since } } } } }),
      prisma.messageRuleRun.count({ where: { ruleId: rule.id, state: 'SKIPPED', reason: 'STOPPED', updatedAt: { gte: since } } }),
    ])
    const older = runs.length ? 0 : await prisma.messageRuleRun.count({ where: { ruleId: rule.id, messages: { some: { createdAt: { gte: since } } } } })
    const drafts = runs.flatMap((run) => draftOf(run) ?? [])
    const hours = dayHours(rule)
    return {
      id: rule.id, name: rule.name, stamp: stampOf(rule), isOn: rule.isOn, yes: state.automation === 'SEND' && !!rule.sendYesAt, week, sent, changed, stopped, drafts,
      hours: `Between ${clock(hours.sendFrom)} and ${clock(hours.sendTo)} on the buyer’s clock`,
      channels: rule.channels.flatMap((channel) => (FIRST_WAY[channel] ? [{ name: channelName(channel), open: routeState(FIRST_WAY[channel], switches).open }] : [])),
      held: hours.sendFrom >= hours.sendTo ? `Its hours lie only in the night, and nothing goes by itself between ${clock(DAY_TO)} and ${clock(DAY_FROM)}. Change its hours first.` : rule.mode === 'DRAFT' ? 'This message says “Drafts first”. Change that in its window first.' : drafts.length ? null : older ? 'It was changed, and it wrote no draft since then. Wait for a new draft, then read it here.' : 'It wrote no draft in the last 30 days, so there is nothing to read yet. Let it write some drafts first.',
    }
  }))
  const held = sendHeld() ?? (!kinds.length ? 'No message is on. Switch one on and let it write drafts for some days.' : kinds.every((kind) => kind.held) ? 'First read some drafts. Choose “Drafts first”, wait for the first ones, then come back.' : null)
  return { kinds, most: state.dailyMax, mostEver: DAILY_MOST, waiting, refusals: REFUSALS_A_DAY, held, readAt: now.toISOString() }
}

/** An owner's yes, for exactly the messages that are ticked and exactly as they were read. A message that is not ticked makes drafts. */
export async function letGo(input: Record<string, unknown>, who: { actor: string; isOwner: boolean }, now = new Date()): Promise<AutomationState> {
  if (!who.isOwner) refuse('HELD', 'Only an owner can let messages go by themselves. Ask an owner.')
  if (sendHeld()) refuse('SWITCH_OFF', sendHeld()!)
  const age = typeof input.readAt === 'string' ? now.getTime() - Date.parse(input.readAt) : NaN
  if (input.yes !== true || !(age > -60_000 && age < ASK_LIVES_MS)) refuse('VERSION', 'Read the last drafts first. They are read again now.')
  const most = typeof input.most === 'number' && Number.isInteger(input.most) && input.most >= 1 && input.most <= DAILY_MOST ? input.most : refuse('BAD_INPUT', `Say how many a day at most: 1 to ${DAILY_MOST}.`)
  const ticked = new Map((Array.isArray(input.kinds) ? input.kinds : []).flatMap((kind: { id?: unknown; stamp?: unknown } | null) => (typeof kind?.id === 'string' && typeof kind.stamp === 'string' ? [[kind.id, kind.stamp] as const] : [])))
  if (!ticked.size) refuse('BAD_INPUT', 'Tick at least one message.')
  const ask = await readSendAsk(now)
  for (const [id, stamp] of ticked) {
    const kind = ask.kinds.find((k) => k.id === id) ?? refuse('VERSION', 'One of these messages is not on any more. Read them again.')
    if (kind.held) refuse('HELD', `“${kind.name}”: ${kind.held}`)
    if (kind.stamp !== stamp) refuse('VERSION', `“${kind.name}” was changed in the meantime. Read its drafts again.`)
  }
  await prisma.$transaction(async (tx: Tx) => {
    await holdSettings(tx, who.actor)
    const before = await readState(tx)
    const goes = before.automation === 'SEND' && !before.pausedAt && !!before.sendYesAt
    const at = new Date()
    await writeStateIn(tx, { automation: 'SEND', automationSetAt: at, sendDailyMax: most, pausedAt: null, pausedBy: null, pausedWhy: null, ...(goes ? {} : { sendYesAt: at, sendYesBy: who.actor }) }, 'message-automation.mode', who.actor, { goesByItself: ask.kinds.filter((kind) => ticked.has(kind.id)).map((kind) => kind.name).join(', ') })
    for (const [id, stamp] of ticked) {
      await tx.$queryRaw`SELECT id FROM "MessageRule" WHERE id = ${id} FOR UPDATE`
      const rule = (await readRules(tx)).find((r) => r.id === id)
      if (!rule?.isOn || stampOf(rule) !== stamp) refuse('VERSION', 'One of these messages was changed in the meantime. Read its drafts again.')
      // One that goes by itself already keeps its moment.
      if (!goes || !rule!.sendYesAt) await tx.messageRule.update({ where: { id }, data: { sendYesAt: at } })
    }
    await tx.messageRule.updateMany({ where: { id: { notIn: [...ticked.keys()] }, sendYesAt: { not: null } }, data: { sendYesAt: null } })
  })
  return readState()
}
