import type { BasketRead } from '../api'
import type { TaskOutcome } from '../../tasks/shared/task-api'
import { passesHere, waitingCheckOf, type SignHeld } from './model'

/**
 * "Passed and release" whose answer was lost on the way. The office may have signed and released: then the page read the basket anew, said "this basket is in
 * another department, take it here" beside "no network, press again", and who took it pulled a released basket back. The office tells what became of a press
 * when it is asked again under the same id, and never signs twice. So it is asked:
 *
 *   at once       a few times, while the person still stands before it
 *   seen later    the page reads that nobody signs this basket here any more: asked once more, and the person reads that it is released, with its undo
 *   pressed again the same press is the same id
 *
 * Never by itself after that: it is a signature, and one that did not arrive waits for the person's own press.
 */
export const ASK_AGAIN_MS = [1_500, 3_000, 5_000] as const
/** A server that hangs holds the press no longer than this. */
export const ASK_UNTIL_MS = 30_000

export const answerLost = (answer: TaskOutcome<unknown>): boolean => !answer.ok && (answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable')

/** `still`: the person is on this page. */
export async function askUntilAnswered<T>(ask: () => Promise<TaskOutcome<T>>, still: () => boolean): Promise<TaskOutcome<T>> {
  const end = Date.now() + ASK_UNTIL_MS
  let answer = await ask()
  for (const pause of ASK_AGAIN_MS) {
    if (!answerLost(answer) || Date.now() + pause > end) break
    await new Promise((resolve) => setTimeout(resolve, pause))
    if (!still()) break
    answer = await ask()
  }
  return answer
}

export interface LostSign {
  readonly bundleId: string
  readonly held: SignHeld
}

/** What a press says, without its id and without the statement that is given later. */
const said = ({ act, body: { clientEventId: _id, notMakerStatement: _later, ...body } }: SignHeld): string => JSON.stringify([act, body])

/** The next press on the same basket that says the same IS the lost one. */
export const asTheLostOne = (lost: LostSign | null, bundleId: string, next: SignHeld): SignHeld =>
  lost !== null && lost.bundleId === bundleId && said(lost.held) === said(next) ? { ...next, body: { ...next.body, clientEventId: lost.held.body.clientEventId } } : next

/** Nobody signs this basket here any more: the lost press went through, or somebody else's did. The office knows which. */
export const nobodySignsNow = (lost: LostSign | null, bundleId: string, check: BasketRead['check']): boolean => lost !== null && lost.bundleId === bundleId && !passesHere(check) && waitingCheckOf(check) === null
