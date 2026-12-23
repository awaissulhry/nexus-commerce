import type { FactoryEnv } from '../../env'
import { RelayError, type PrintRelayAdapter, type RelayJob } from './port'

/**
 * The FAKE print relay (local and test runs only): it records every job it is given and sends nothing anywhere — no
 * socket, no file, no printer. It keeps the port's promise of idempotency (a job submitted again answers the same relay
 * id and is recorded once), and a test can make the next submissions fail, to see the retries, or report a job as
 * printed, the way a real relay will.
 *
 * In a practice copy (FACTORY_ENV local) it is a PRACTICE PRINTER: a moment after it took a job it says "printed", as a real one does, so the pages
 * show what they show with a real printer. One whose address begins with the word "off" never answers: so a person sees that too. In a test it says nothing by
 * itself, unless the test asks for it. Refused with FACTORY_ENV staging or production, where a printer needs a real
 * relay (the Owner's choice, A1 §9 question 5).
 */

export interface RecordedPrintJob {
  readonly relayJobId: string
  readonly job: RelayJob
}

export interface FakePrintRelay extends PrintRelayAdapter {
  /** Every job taken, once each, in order. */
  readonly jobs: readonly RecordedPrintJob[]
  /** Every submit call, the refused and repeated ones included. */
  readonly attempts: readonly string[]
  /** The next `count` submissions fail with this message (retryable unless said otherwise). */
  failNext(count: number, options?: { readonly message?: string; readonly retryable?: boolean }): void
}

/** How long the practice printer needs for a label. */
export const PRACTICE_PRINTS_MS = 1_500
/** "off", "off-line", "OFF:9100": a practice printer that does not answer. Never "office". */
export const practiceIsOff = (address: string): boolean => /^off(line)?(?![a-z0-9])/i.test(address.trim())

export interface FakePrintRelayOptions {
  readonly environment: FactoryEnv['FACTORY_ENV']
  /** After how long it says "printed"; null: never. Default: PRACTICE_PRINTS_MS in a practice copy, never in a test. */
  readonly printsAfterMs?: number | null
}

export function fakePrintRelay(options: FakePrintRelayOptions): FakePrintRelay {
  if (options.environment !== 'local' && options.environment !== 'test') {
    throw new Error(`The fake print relay is for local and test runs only; with FACTORY_ENV=${options.environment} a printer needs a real relay.`)
  }
  const { printsAfterMs = options.environment === 'local' ? PRACTICE_PRINTS_MS : null } = options
  const jobs: RecordedPrintJob[] = []
  const attempts: string[] = []
  const failures: { message: string; retryable: boolean }[] = []
  return {
    kind: 'FAKE',
    jobs,
    attempts,
    failNext(count, failure = {}) {
      for (let index = 0; index < count; index++) failures.push({ message: failure.message ?? 'The fake relay did not answer.', retryable: failure.retryable ?? true })
    },
    async submit(job) {
      attempts.push(job.jobId)
      const failure = failures.shift()
      if (failure) throw new RelayError(failure.message, failure.retryable)
      const known = jobs.find((entry) => entry.job.jobId === job.jobId)
      if (known) return { relayJobId: known.relayJobId }
      const relayJobId = `fake-${jobs.length + 1}`
      jobs.push({ relayJobId, job })
      return { relayJobId }
    },
    ...(printsAfterMs === null
      ? {}
      : {
          practice: {
            async says(job) {
              if (practiceIsOff(job.printer.target)) return null
              // It holds up no worker that stops.
              await new Promise<void>((done) => void setTimeout(done, printsAfterMs).unref())
              return 'PRINTED'
            },
          },
        }),
  }
}
