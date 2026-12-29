/** Settings › Catalog set-up — what Families, Attributes and Workflows share: codes made from names, kinds and refusals in words. Pure. */

/** The server's rule for a code: small letters, digits and "_", a letter first. It never changes afterwards, so a person sees it before. */
export const CODE = /^[a-z][a-z0-9_]{0,63}$/
/** "CE Certification" → "ce_certification"; "3D Mesh" → "x_3d_mesh". */
export function codeFrom(name: string): string {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return (/^[a-z]/.test(plain) || !plain ? plain : `x_${plain}`).slice(0, 64).replace(/_+$/, '')
}
export const codeProblem = (code: string): string | undefined => (!code || CODE.test(code) ? undefined : 'Small letters, digits and _, and a letter first.')

export const KINDS = [
  { value: 'text', label: 'Text' }, { value: 'textarea', label: 'Long text' }, { value: 'number', label: 'Number' }, { value: 'boolean', label: 'Yes or no' }, { value: 'select', label: 'One choice' },
  { value: 'multiselect', label: 'Several choices' }, { value: 'date', label: 'Date' }, { value: 'reference', label: 'Link to a record' }, { value: 'asset', label: 'File or photo' },
] as const
export const kindWords = (type: string): string => KINDS.find((one) => one.value === type)?.label ?? type
export const hasChoices = (type: string): boolean => type === 'select' || type === 'multiselect'

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const channelWord = (code: string): string => (code === '*' ? 'every channel' : CHANNEL[code] ?? code)

/** The server's refusals are written for programs; these are the same in the words of the page. Any other sentence stays as it is. */
const SAID: ReadonlyArray<readonly [RegExp, string]> = [
  [/code ".*" already exists/i, 'There is one with this code already. Choose another code.'],
  [/cannot delete group/i, 'It still has attributes. Move them into another group first.'],
  [/would create a cycle/i, 'This family stands under the one you change, so it cannot be above it too.'],
  [/hierarchy depth would exceed (\d+)/i, 'Families can stand at most 8 deep under each other.'],
  [/cannot be its own parent/i, 'A family cannot stand under itself.'],
  [/code is required and must be lowercase/i, 'The code takes small letters, digits and _, with a letter first.'],
  [/would break workflow invariants|stage validation failed/i, 'A way needs exactly one first step, and at least one last step.'],
  [/(not found|does not exist)$/i, 'It is not here any more. Read the page again.'],
]
export const refusalWords = (error: string): string => SAID.find(([when]) => when.test(error))?.[1] ?? error
