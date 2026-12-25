/**
 * One piece, one return. A person makes a return by hand (the parcel lies on the table, or the buyer wrote), and later the list of the
 * channel brings the same one. It is the same return: it gets the channel's number, and nothing that the person did is undone. Without
 * this the piece stood in two returns, went into stock two times and could be paid two times (25 December 2026).
 *
 * Joined only when there is no doubt: open returns of this order, made by hand (no number of the channel), that hold together exactly
 * the lines the channel names, each line once (a swap takes one return apart into two: the oldest gets the number). The same line in
 * two of them, or another piece in one: a return of its own, and a person looks.
 *
 * Amazon tells every line of a parcel by itself (`oneByOne`). The first line brings the number; the next ones belong to the same return,
 * which `joined` says: nothing more is to do then.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

/** In the log of the return. */
export const JOINED = 'join-channel'

/** A line of the channel's return: tied to its order line, or known by its SKU alone. */
export interface AskedPiece { orderItemId: string | null; sku: string }

export async function handMadeReturn(input: { channel: string; orderId: string | null; pieces: readonly AskedPiece[]; oneByOne?: boolean }): Promise<{ id: string; version: number; joined: boolean } | null> {
  if (!input.orderId || !input.pieces.length) return null
  const open = await prisma.return.findMany({
    where: { orderId: input.orderId, channel: input.channel, ...(input.oneByOne ? {} : { channelReturnId: null }), closedAt: null, isFbaReturn: false, status: { not: 'REJECTED' }, items: { some: {} } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, version: true, channelReturnId: true, items: { select: { orderItemId: true, sku: true } } },
  })
  const same = (a: AskedPiece, b: AskedPiece) => (a.orderItemId && b.orderItemId ? a.orderItemId === b.orderItemId : a.sku.toLowerCase() === b.sku.toLowerCase())
  const fits = open.filter((r) => (input.oneByOne ? input.pieces.every((p) => r.items.some((i) => same(p, i))) : r.items.every((i) => input.pieces.some((p) => same(p, i)))))
  const once = fits.length > 0 && input.pieces.every((p) => fits.filter((r) => r.items.some((i) => same(p, i))).length === 1)
  if (!once) return null
  const [{ id, version, channelReturnId }] = fits
  // It has a number: from this door, or because the channel made it. Only the first is a return of a person.
  if (channelReturnId && !(await prisma.auditLog.count({ where: { entityType: 'Return', entityId: id, action: JOINED } }))) return null
  return { id, version, joined: !!channelReturnId }
}

/**
 * Gives a return made by hand the number and the words of the channel. false = somebody changed it in this moment: the next read of the
 * channel tries again, and nothing is made twice. `data`: what only the channel knows. The day the buyer asked is the channel's; the
 * goods, the grade and the money stay as the person left them.
 *
 * `asks`: the buyer still waits for a yes on the page of the channel. Our own yes stands already (a return made by hand is agreed), so a
 * person must say it there: the window says so. Nothing is sent by joining.
 */
export async function joinHandMade(found: { id: string; version: number }, channelReturnId: string, data: Prisma.ReturnUpdateManyMutationInput, about: { source: string; channel: string; asks: boolean }): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.return.updateMany({ where: { id: found.id, version: found.version, channelReturnId: null }, data: { ...data, channelReturnId, version: { increment: 1 } } })
    if (!count) return false
    await tx.auditLog.create({ data: { userId: null, entityType: 'Return', entityId: found.id, action: JOINED, metadata: { source: about.source, channelReturnId } } })
    if (about.asks) await tx.returnChannelStep.create({ data: { returnId: found.id, channel: about.channel, kind: 'YES', state: 'BY_HAND', channelWords: 'You took it back here already, and the buyer still waits for the answer there.' } })
    return true
  })
}
