import type { Prisma } from '@nexus/factory-db'

/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1 "Files like Gmail", N11; contract § 2): a LIVE file is one a person still finds in
 * a record's files — neither DELETED (gone for good) nor REMOVED (taken out of an order's files: its bytes kept, it can be put back).
 * Every read that said `status: { not: 'DELETED' }` and that a removed order file can reach (the ★ rows of the session's REMOVED sweep)
 * says `status: LIVE_FILE_STATUS` instead; history, erasure and retention keep reading `not DELETED` (a removed file is still held).
 * Session 5 uses the same helper for its thread reads.
 */
export const LIVE_FILE_STATUS: NonNullable<Prisma.StoredFileWhereInput['status']> = { notIn: ['DELETED', 'REMOVED'] }

/** The statuses a person no longer finds in a record's files. */
export const GONE_FILE_STATUSES: ReadonlySet<string> = new Set(['DELETED', 'REMOVED'])

/** The file is live (in a record's files): not DELETED, not REMOVED. */
export const isLiveFile = (status: string): boolean => !GONE_FILE_STATUSES.has(status)

/** An upload that was announced and has not come after this time will not come any more: its address lived for five minutes. */
const COMES_WITHIN_MS = 15 * 60 * 1000

/**
 * The files that take a place where only so many may stand (twelve photos of a parcel). One that was announced and never came gives its place back, or bad
 * Wi-Fi would fill all of them with nothing. `again`: the same photo announced once more does not stand beside itself.
 */
export function takesAPlace(now: Date, again?: { readonly sha256: string }): Prisma.StoredFileWhereInput {
  return {
    status: LIVE_FILE_STATUS,
    OR: [{ status: { not: 'PENDING_UPLOAD' } }, { createdAt: { gte: new Date(now.getTime() - COMES_WITHIN_MS) } }],
    ...(again ? { NOT: { status: 'PENDING_UPLOAD', sha256: again.sha256 } } : {}),
  }
}
