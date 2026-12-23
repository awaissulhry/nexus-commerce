import { PROTECTION_GOES } from '@nexus/factory-domain/product/styles/protection'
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

/**
 * owr-f1-b / owr-s4-29: a part read refused with 429 is asked ONE more time, quietly (its Retry-After, else ~2 s; a longer wait goes to the
 * part at once). FR-10 (fix round 2026-12-21, R2 #10): the ONE rule moved to lib/api/read-once-more.ts, so the office order page's parts
 * use it too; the Styles screens keep reading it from here (a revision chosen meanwhile drops the old read: `still`).
 */
export { LIMITED_RETRY_MAX_MS, LIMITED_RETRY_MS, readOnceMore } from '../../../lib/api/read-once-more'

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
    // Pieces of it are out there as protective: only who keeps the declarations says that it is not protective any more.
    if (paths.includes(`check/${PROTECTION_GOES}`)) return { key: 'problem.write.protection', reload: false, paths }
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
