import { isApiError, issuePath } from '../../../lib/api/errors'

/**
 * The Styles screens' problems in their own words (apps/factory-web CLAUDE.md: never the API's message): a message key
 * of the `products` catalogue per error kind, and whether the screen reads the record again (a 409: someone else moved
 * it, or its state no longer allows the change — COL-078: never overwritten).
 */

export function readProblem(error: unknown): string {
  if (!isApiError(error)) return 'problem.read.internal'
  switch (error.kind) {
    case 'signed_out':
    case 'forbidden':
    case 'not_found':
    case 'unavailable':
    case 'rate_limited':
    case 'contract':
      return `problem.read.${error.kind}`
    default:
      return 'problem.read.internal'
  }
}

/** owr-f1-b (owr-s4-20b open): how long a refused (429) part read waits before its one quiet retry when the answer names no wait. */
export const LIMITED_RETRY_MS = 2000
/** owr-s4-29 (F1): the longest wait a quiet retry takes; an answer that asks a longer one goes to the part at once (Try again). */
export const LIMITED_RETRY_MAX_MS = 10_000

/**
 * owr-f1-b (owr-s4-20b open): a part read the API refused with 429 ("too many requests") is asked ONE more time, quietly; a second
 * refusal, or any other error, goes to the caller as it is (the part says why, with Try again). owr-s4-29 (F1): the wait is the
 * answer's own Retry-After (the web's ApiError keeps it now), else ~2 s (`LIMITED_RETRY_MS`); an answer that asks for more than
 * `LIMITED_RETRY_MAX_MS` is not waited for quietly — the part says why at once. `still`: whether the same part is still wanted when the
 * wait ends — a revision chosen meanwhile asks its own parts, so the old read is dropped (it never settles: the newer read owns the part).
 */
export function readOnceMore<T>(read: () => Promise<T>, still: () => boolean = () => true, later: (run: () => void, ms: number) => void = (run, ms) => void setTimeout(run, ms)): Promise<T> {
  return read().catch((error: unknown) => {
    if (!isApiError(error) || error.kind !== 'rate_limited') throw error
    const wait = error.retryAfterMs ?? LIMITED_RETRY_MS
    if (wait > LIMITED_RETRY_MAX_MS) throw error
    return new Promise<T>((resolve, reject) => {
      later(() => {
        if (still()) read().then(resolve, reject)
      }, wait)
    })
  })
}

export interface WriteProblem {
  key: string
  /** Read the record again (it changed meanwhile). */
  reload: boolean
  /** The refused fields' paths (`code`, `sizes/2`), for a form to point at. */
  paths: string[]
}

export function writeProblem(error: unknown): WriteProblem {
  if (!isApiError(error)) return { key: 'problem.write.internal', reload: false, paths: [] }
  const paths = error.issues.map((issue) => issuePath(issue)).filter((path) => path !== '')
  if (error.kind === 'conflict') {
    const moved = error.code === 'version_conflict' || paths.some((path) => path.split(/[./]/).includes('version'))
    if (moved) return { key: 'problem.write.moved', reload: true, paths }
    // owb-pd8b (pd3): the BOM's own rules (the main material, the same material twice): nothing moved, the Materials tab says why.
    if (paths.some((path) => /^refusal\/(MAIN_REQUIRED|SAME_MATERIAL)$/.test(path))) return { key: 'problem.write.bomRule', reload: false, paths }
    // owr-s4-6 (C9): the leathers' own rules (owr-s4-5a LEATHER_REFUSALS): nothing moved, Main material says why in words.
    const leather = paths.map((path) => /^refusal\/(NOT_DRAFT|NO_MAIN_LINE|NOT_LEATHER|MAIN_TAKEN_OUT|TWICE|SHARED_GROUP)$/.exec(path)?.[1]).find((code) => code !== undefined)
    if (leather) return { key: `problem.write.leather.${leather}`, reload: false, paths }
    // B-W2b-95: a BOM line that pattern pieces are cut from (removed, or turned into a material their grades cannot take).
    if (paths.some((path) => /^pieces\//.test(path))) return { key: 'problem.write.piecesUse', reload: false, paths }
    // A release refused with its blockers: the check on the page says which.
    if (paths.some((path) => /^(lines|routing|bom|sizes|colourways)\b/.test(path))) return { key: 'problem.write.blocked', reload: true, paths }
    if (/taken/i.test(error.message) || paths.includes('code')) return { key: 'problem.write.codeTaken', reload: false, paths }
    return { key: 'problem.write.state', reload: true, paths }
  }
  if (error.kind === 'step_up') return { key: 'problem.write.stepUp', reload: false, paths }
  if (error.kind === 'invalid') return { key: 'problem.write.invalid', reload: false, paths }
  if (['signed_out', 'forbidden', 'not_found', 'rate_limited', 'unavailable'].includes(error.kind)) return { key: `problem.write.${error.kind}`, reload: error.kind === 'not_found', paths }
  return { key: 'problem.write.internal', reload: false, paths }
}
