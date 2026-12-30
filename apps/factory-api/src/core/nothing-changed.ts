import { said } from '@nexus/factory-domain/core/errors'
/**
 * A save that changes nothing (every value sent is the record's already): it writes nothing (no version move, no audit row, no
 * event) and answers 200 with the record as it is (FR-25; as quality/complaints/steps.ts did first, FR-EC-P1).
 *
 * command() commits only a write with its audit row ("every write is audited"), so a command that finds nothing to change may not
 * simply return: its work throws `new NothingChanged(kept)` after every permission, version and wall check has run, the command's
 * transaction ends with nothing written, and `.catch(ifNothingChanged(…))` after the command turns it back into the answer.
 *
 * `kept` is what the work read for that answer. Read it inside only when the command moved nothing before the throw: a command
 * with a `record` bumps that record's version first (core/command.ts guardRecord), so its answer is read after the command.
 */
export class NothingChanged<Kept = undefined> extends Error {
  constructor(readonly kept?: Kept) {
    super(said('Nothing changed: nothing is written.', 'Non è cambiato niente: non si scrive niente.'))
    this.name = 'NothingChanged'
  }
}

/** For `.catch` after command(): the answer when its work threw NothingChanged; any other error is thrown again. */
export function ifNothingChanged<Answer, Kept = undefined>(answer: (kept: Kept) => Answer | Promise<Answer>): (error: unknown) => Promise<Answer> {
  return async (error: unknown) => {
    if (error instanceof NothingChanged) return answer(error.kept as Kept)
    throw error
  }
}
