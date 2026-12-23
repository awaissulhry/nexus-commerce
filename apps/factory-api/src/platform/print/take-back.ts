import { command, type CommandCaller } from '../../core/command'
import { TAKEN_BACK } from './rules'

/**
 * Print jobs that still wait (QUEUED) taken back: what they print is not good any more, or it was printed another way. No printer has seen
 * them, so nothing comes out later. FAILED with the words TAKEN_BACK, and "retry" refuses those (jobs.ts retryJob). One the worker hands over in
 * this very moment stays taken back, and keeps the relay's id when the relay took it: it may come out. A job that is SENT can not be called
 * back: whoever asks says so on their screen. The caller is the office's or the tenant's system one (the floor's database role
 * changes no print job) and has checked who may do it. Answers the ones it took back.
 */
export async function takeBackJobs(caller: CommandCaller, jobIds: readonly string[], idempotencyKey?: string): Promise<readonly string[]> {
  if (jobIds.length === 0) return []
  const ids = [...new Set(jobIds)].sort()
  const { result } = await command(caller, { name: 'print.takeBack', idempotencyKey, input: { jobIds: ids } }, async ({ tx, audit, emit, now }) => {
    // The rows first, in one order: a printer's station or the worker that takes one in this moment has it, and it is let alone.
    const waiting = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "PrintJob" WHERE id = ANY(${ids}::uuid[]) AND status = 'QUEUED' ORDER BY id FOR UPDATE`
    for (const { id } of waiting) {
      const job = await tx.printJob.update({ where: { id }, data: { status: 'FAILED', failedAt: now, lastError: TAKEN_BACK, version: { increment: 1 } }, select: { companyId: true, siteId: true, printerId: true, attempts: true } })
      audit({ recordType: 'PrintJob', recordId: id, companyId: job.companyId, siteId: job.siteId, before: { status: 'QUEUED' }, after: { status: 'FAILED', lastError: TAKEN_BACK } })
      emit({ type: 'print.job_changed', subject: id, companyId: job.companyId, siteId: job.siteId, payload: { jobId: id, printerId: job.printerId, status: 'FAILED', attempts: job.attempts } })
    }
    return { taken: waiting.map((job) => job.id) }
  })
  return result.taken
}
