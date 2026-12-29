/**
 * One press over many prices (Set price, Use this price, New sale, End sale, Undo): each listing is its own unit. The price door
 * (`channel-price-write.service.ts`) names the one that breaks and goes on with the others; this file adds what a press needs on top:
 *
 *   - small parts: after each part the caller writes down what was changed, so a server that stops in the middle leaves at most one
 *     part without its record, never a whole press;
 *   - a part whose first reads break is named like a broken price: the parts before it are done and written down already;
 *   - `keepRecord`: the record that an Undo reads. The audit log gives up without a word; a record that is needed to take prices back
 *     is tried again, and the caller hears when it could not be kept.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { BROKEN_PRICE, writeChannelPrices, type PriceWriteOutcome, type PriceWriteTarget } from './channel-price-write.service.js'

/** Prices in one part, and in one record. */
export const PRICES_IN_A_PART = 10

type Press = Omit<Parameters<typeof writeChannelPrices>[0], 'targets' | 'tx'>
const broken = (t: PriceWriteTarget): PriceWriteOutcome =>
  ({ listingId: t.listingId, productId: null, channel: null, marketplace: null, outcome: 'refused', reason: BROKEN_PRICE, broken: true, version: 0, guarded: t.expectedVersion !== undefined, queueId: null })

/**
 * `after`: what one part did, before the next one begins. One price alone that breaks throws, as at the door (nothing was saved), unless
 * the press asks for its name (`nameBroken`).
 */
export async function writeEachPrice(targets: readonly PriceWriteTarget[], press: Press, after?: (results: PriceWriteOutcome[]) => Promise<void>): Promise<PriceWriteOutcome[]> {
  const all: PriceWriteOutcome[] = []
  const named = press.nameBroken === true || targets.length > 1
  for (let from = 0; from < targets.length; from += PRICES_IN_A_PART) {
    const part = targets.slice(from, from + PRICES_IN_A_PART)
    const results = await writeChannelPrices({ ...press, targets: part, ...(named ? { nameBroken: true as const } : {}) }).then((w) => w.results, (error: unknown) => {
      if (!named) throw error
      logger.error('prices: a part of a press could not be read', { prices: part.length, error: error instanceof Error ? error.message : String(error) })
      return part.map(broken)
    })
    all.push(...results)
    await after?.(results)
  }
  return all
}

const TRIES_AFTER_MS = [0, 200, 1_000]
/** Writes a record that an Undo needs. False when the database did not take it, also not the third time. */
export async function keepRecord(data: Prisma.AuditLogUncheckedCreateInput): Promise<boolean> {
  for (const [i, wait] of TRIES_AFTER_MS.entries()) {
    if (wait) await new Promise((go) => setTimeout(go, wait))
    try { await prisma.auditLog.create({ data }); return true } catch (error) {
      logger.error('prices: the record for Undo was not kept', { entityId: data.entityId, action: data.action, try: i + 1, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return false
}
