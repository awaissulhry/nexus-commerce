import type { FactoryDatabase } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { defineCron, type CronJob } from '../../core/cron'
import type { Log } from '../../core/queue'
import { activeTenants, asSystem } from '../outbox/system'

/**
 * What a command answered is kept for thirty days (core/command.ts RECEIPT_TTL_MS), so that a press that comes twice is done once. The answer
 * holds what the screen showed: names, addresses, phones. Every night the answers whose day has passed go (GDPR art. 5(1)(e)); the same press
 * sent after that is a new press. Only answers to people: the system's own say that something was done once for good (a mail that was sent),
 * and stay. The database lets nothing else go (`factory_kept_answers_away`; no runtime role may delete from the ledger itself).
 */
export const KEPT_ANSWERS_JOB = 'commands.keptAnswersAway'
const BATCH = 5_000
/** At most so many batches a tenant and night: what is left goes the next one. */
const BATCHES = 200

export interface KeptAnswersOptions {
  readonly database: FactoryDatabase
  readonly log: Log
}
export interface KeptAnswersResult {
  readonly answers: number
  readonly failed: number
}

async function answersAway(database: FactoryDatabase, tenantId: string, requestId: string): Promise<number> {
  let gone = 0
  for (let batch = 0; batch < BATCHES; batch++) {
    // Each batch its own short transaction: no command waits for the whole night's work.
    const [row] = await asSystem(database, tenantId, requestId, (client) => client.$queryRaw<{ gone: number }[]>`SELECT "factory_kept_answers_away"(${BATCH}::integer) AS gone`)
    gone += row?.gone ?? 0
    if ((row?.gone ?? 0) < BATCH) break
  }
  return gone
}

/** One night over every active tenant (the cron's; tests call it directly). The log says how many, never whose. */
export async function keptAnswersAway(options: KeptAnswersOptions): Promise<KeptAnswersResult> {
  const requestId = `kept-answers-${newId()}`
  let answers = 0
  let failed = 0
  for (const tenantId of await activeTenants(options.database)) {
    try {
      answers += await answersAway(options.database, tenantId, requestId)
    } catch (error) {
      failed++
      options.log.error({ err: error, tenantId }, 'the kept answers of a tenant could not be taken away; tried again next night')
    }
  }
  const result = { answers, failed }
  options.log.info({ ...result }, 'kept answers taken away after their day')
  return result
}

/** The scheduler's cron: 02:40 every night, one replica per tick. */
export function keptAnswersCron(options: KeptAnswersOptions): CronJob {
  return defineCron({
    name: KEPT_ANSWERS_JOB,
    schedule: '40 2 * * *',
    lockTtlMs: 3_600_000,
    async run() {
      await keptAnswersAway(options)
    },
  })
}
