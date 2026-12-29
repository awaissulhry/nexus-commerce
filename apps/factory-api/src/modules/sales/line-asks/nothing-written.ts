import { said } from '@nexus/factory-domain/core/errors'
/**
 * s2-lines-tabs (session 2 PR 3): a command that finds nothing to write — every row of a batch refused, or asked already by another tab; a
 * second click of "Ask again". core/command refuses a run that leaves no history row, so the work leaves by throwing this with its answer:
 * the run is rolled back, no receipt is kept of it, and the person reads the answer (each row's own words) instead of an error.
 */
export class NothingWritten<T> extends Error {
  constructor(readonly answer: T) {
    super(said('Nothing to write.', 'Non c’è niente da scrivere.'))
  }
}

/** The command's result, or the answer of a run that had nothing to write; any other error is the caller's. */
export async function answerOf<T>(run: () => Promise<{ readonly result: T }>): Promise<T> {
  try {
    return (await run()).result
  } catch (error) {
    if (error instanceof NothingWritten) return (error as NothingWritten<T>).answer
    throw error
  }
}
