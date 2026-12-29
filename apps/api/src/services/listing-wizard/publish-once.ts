/**
 * The listing wizard sends a channel once. Before a channel is asked, its line in `ListingWizard.submissions` is taken by one hand
 * ("SUBMITTING", under a lock on the wizard); a second press, a second window or a press after no answer finds it taken. What is live or
 * on its way is never sent again. Each answer goes into its own line only, so two channels at once do not write over each other.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import type { SubmissionEntry } from './channel-publish.service.js'

/** So long a channel may take to answer. After it nobody knows what the channel did, and a person must look. */
const NO_ANSWER_MS = 10 * 60_000
const NAMES: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', WOOCOMMERCE: 'WooCommerce', ETSY: 'Etsy' }
const nameOf = (platform: string) => NAMES[platform.toUpperCase()] ?? platform

export const PUBLISHING_NOW = 'This listing is being published at this moment. Nothing was sent a second time. Wait for the answer, then look again.'

/** A line whose answer never came is a failed one, with what to do before the next try. */
export const settled = (entry: SubmissionEntry, now = Date.now()): SubmissionEntry => (entry.status === 'SUBMITTING' && now - Date.parse(entry.updatedAt) > NO_ANSWER_MS
  ? { ...entry, status: 'FAILED', error: `${nameOf(entry.platform)} gave no answer. Look on ${nameOf(entry.platform)} if the listing is there before you press Retry.` } : entry)
const isOut = (entry: SubmissionEntry) => entry.status === 'LIVE' || entry.status === 'SUBMITTED'
const linesOf = (value: unknown): SubmissionEntry[] => (Array.isArray(value) ? (value as SubmissionEntry[]) : [])

function overallStatus(entries: readonly SubmissionEntry[]): 'DRAFT' | 'SUBMITTED' | 'LIVE' | 'FAILED' {
  if (entries.length === 0) return 'DRAFT'
  if (entries.every((e) => e.status === 'LIVE')) return 'LIVE'
  return entries.some((e) => e.status === 'FAILED') ? 'FAILED' : 'SUBMITTED'
}

type Channel = Pick<SubmissionEntry, 'channelKey' | 'platform' | 'marketplace'>
/**
 * Take these channels. `mine`: the ones the caller must send now; `taken`: another press sends them at this moment. Submit may
 * also add channels that have no line yet; Retry touches only lines that are there.
 */
export async function takeChannels(wizardId: string, channels: readonly Channel[], door: 'submit' | 'retry'): Promise<{ mine: Set<string>; taken: string[] }> {
  return prisma.$transaction(async (tx) => {
    const before = await lockedLines(tx, wizardId)
    const now = new Date().toISOString(), byKey = new Map(before.map((e) => [e.channelKey, settled(e)])), mine = new Set<string>(), taken: string[] = []
    for (const { channelKey, platform, marketplace } of channels) {
      const stands = byKey.get(channelKey)
      if (stands ? isOut(stands) : door === 'retry') continue
      if (stands?.status === 'SUBMITTING') { taken.push(channelKey); continue }
      mine.add(channelKey)
      byKey.set(channelKey, { channelKey, platform, marketplace, status: 'SUBMITTING', submittedAt: now, updatedAt: now })
    }
    // Submit: a channel that is not chosen any more goes from the list, unless it is out.
    const chosen = new Set(channels.map((c) => c.channelKey)), after = [...byKey.values()].filter((e) => door === 'retry' || chosen.has(e.channelKey) || isOut(e) || e.status === 'SUBMITTING')
    if (mine.size) await tx.listingWizard.update({ where: { id: wizardId }, data: { submissions: after as unknown as Prisma.InputJsonValue } })
    return { mine, taken }
  })
}

/** Write the answers into their own lines. `was`: a line that somebody changed since it was read stays as it is (a look, not a send). */
export async function saveAnswers(wizardId: string, answers: readonly SubmissionEntry[], was?: readonly SubmissionEntry[]) {
  return prisma.$transaction(async (tx) => {
    const read = was && new Map(was.map((e) => [e.channelKey, e.updatedAt])), next = new Map(answers.map((e) => [e.channelKey, e]))
    const submissions = (await lockedLines(tx, wizardId)).map((e) => (next.has(e.channelKey) && (!read || read.get(e.channelKey) === e.updatedAt) ? next.get(e.channelKey)! : e))
    const status = overallStatus(submissions), row = await tx.listingWizard.findUniqueOrThrow({ where: { id: wizardId }, select: { completedAt: true } })
    const wizard = await tx.listingWizard.update({
      where: { id: wizardId }, select: { id: true, status: true, completedAt: true },
      data: { submissions: submissions as unknown as Prisma.InputJsonValue, status, completedAt: status === 'LIVE' ? row.completedAt ?? new Date() : row.completedAt },
    })
    return { wizard, submissions, status }
  })
}

async function lockedLines(tx: Prisma.TransactionClient, wizardId: string): Promise<SubmissionEntry[]> {
  await tx.$queryRaw`SELECT id FROM "ListingWizard" WHERE id = ${wizardId} FOR UPDATE`
  return linesOf((await tx.listingWizard.findUniqueOrThrow({ where: { id: wizardId }, select: { submissions: true } })).submissions)
}
