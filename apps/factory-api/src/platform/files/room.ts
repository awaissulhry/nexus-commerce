import type { Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { LIVE_FILE_STATUS } from './live'

/**
 * So many files of one sort may stand at a record: twelve photos of a parcel. Asked twice, each time in the command that writes, and the record is held
 * meanwhile, so many at once are counted one after the other:
 *
 *   a new one    those that stand there, and those announced a moment ago. One that was announced and never came gives its place back, or bad Wi-Fi would
 *                fill all places with nothing. The same announcement again (its Idempotency-Key) makes no new file and is not asked. Behind a link without
 *                a login it keeps its place until the nightly sweep has cleared it (./gone.ts): its bytes may have come, and nobody knows who sent them
 *   it arrives   those that stand there. Who announced more than there is room for, bit by bit, brings no more than fits
 */
export interface Room {
  /** The record's id. */
  readonly at: string
  readonly where: Prisma.StoredFileWhereInput
  readonly most: number
  /** What is said when there is no room. */
  readonly full: () => Error
  /** What was taken out or refused keeps its place: the limit is what somebody may send at all (a link), not what may stand there. */
  readonly forGood?: boolean
  /** Whoever has the link may send: no login. Also true of a room `forGood`. */
  readonly byLink?: boolean
}

/** An upload that was announced and has not come after this time will not come any more: its address lives for five minutes. */
const COMES_WITHIN_MS = 15 * 60 * 1000

const hold = (tx: CommandTx, room: Room) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.file-room', current_setting('factory.tenant_id', true), ${room.at}::text), 0))`

export async function askRoomForNew(tx: CommandTx, room: Room, now: Date): Promise<void> {
  await hold(tx, room)
  const there = await tx.storedFile.count({
    where: {
      AND: [
        room.where,
        room.forGood ? {} : { status: LIVE_FILE_STATUS },
        room.forGood || room.byLink ? {} : { OR: [{ status: { not: 'PENDING_UPLOAD' } }, { createdAt: { gte: new Date(now.getTime() - COMES_WITHIN_MS) } }] },
      ],
    },
  })
  if (there >= room.most) throw room.full()
}

/** There is no room for a file that has come: it goes, and `said` is what the person reads. */
export class NoRoomError extends Error {
  override name = 'NoRoomError'
  constructor(readonly said: Error) {
    super('no room')
  }
}

/** Whether the others that stand there leave no place for this one. */
export async function isFull(db: Pick<CommandTx, 'storedFile'>, room: Room, fileId: string): Promise<boolean> {
  const there = await db.storedFile.count({ where: { AND: [room.where, { id: { not: fileId } }, { status: room.forGood ? { not: 'PENDING_UPLOAD' } : { in: ['AVAILABLE', 'QUARANTINED'] } }] } })
  return there >= room.most
}

export async function askRoomForArrived(tx: CommandTx, room: Room, fileId: string): Promise<void> {
  await hold(tx, room)
  if (await isFull(tx, room, fileId)) throw new NoRoomError(room.full())
}
