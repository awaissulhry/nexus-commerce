import { isApiError, issuePath } from '../../lib/api/errors'

/**
 * "Make the standard label" in one press, where a product without a garment label stops the work (Print and start the work, Quality check):
 * who gets the button, and what is still missing when the label cannot be made, in this app's words. Pure.
 */
export const STANDARD_LABEL_NS = 'standard-label'
export const mayMakeLabel = (permissions: readonly string[]): boolean => permissions.includes('compliance.labels.manage')

/** The facts a label may not go without, by the refusal's path (API compliance/labels/standard). */
const MISSING = ['makerName', 'makerAddress', 'style/ppeStandard', 'style/ppeClass', 'layout/notifiedBodyNumber'] as const

/** Why the label was not made, as message keys (`problem.<key>`), each once. */
export function labelProblems(error: unknown): string[] {
  if (!isApiError(error)) return ['failed']
  if (error.kind === 'forbidden') return ['forbidden']
  const paths = error.issues.map((issue) => issuePath(issue) ?? '')
  const named = MISSING.filter((path) => paths.includes(path)).map((path) => path.split('/').at(-1)!)
  // A name without an address is one thing to fix: the company's (or the customer's) own data.
  const keys = named.includes('makerName') ? named.filter((key) => key !== 'makerAddress') : named
  if (paths.some((path) => path !== '' && !(MISSING as readonly string[]).includes(path))) keys.push('other')
  if (keys.length > 0) return keys
  return [error.kind === 'conflict' ? 'started' : 'failed']
}

/** The label's own page, with the product chosen: where a label is finished by hand. */
export const labelsHref = (prefix: string, styleId: string): string => `${prefix}/compliance/labels?new=1&style=${encodeURIComponent(styleId)}`
