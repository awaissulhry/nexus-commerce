import { isApiError, issuePath } from '../../../../../lib/api/errors'
import { writeProblem } from '../../../../warehouse/shipments/model'
import type { Said } from './model'

/** Why a press in one of the print's windows did not go through, in words a person reads: never a sentence about something else, and never only in English. */
export interface PrintRefusal {
  /** The server's sentence in both languages; it wins. */
  readonly words?: { readonly en: string; readonly it: string }
  /** Else this app's own: a word of `print-start`. */
  readonly own?: Said
  /** Else a word of `shipments` (problem.write.*): the session ended, the factory does not answer. */
  readonly key?: string
  /** What the server said beside it. */
  readonly detail: string | null
  /** A file that does not open here: a person opens it themselves. */
  readonly file?: { readonly name: string; readonly bytes: Uint8Array }
}

export function refusedOf(error: unknown): PrintRefusal {
  const said = writeProblem(error)
  const issues = isApiError(error) ? error.issues : []
  // The open questions of the print (`problem/…`) are named by the window itself, once it read again.
  const words = issues.find((issue) => !issuePath(issue).startsWith('problem/') && issue.words)?.words
  if (words) return { words, detail: null }
  // A state that does not fit: the window read itself again, and names what is open. There is no shipment here.
  if (said.key === 'problem.write.state' || said.key === 'problem.write.moved') return { own: { key: 'refused' }, detail: issues.some((issue) => issuePath(issue).startsWith('problem/')) ? null : (said.detail ?? null) }
  return { key: said.key, detail: said.detail ?? null }
}
