import { PRODUCT_DRAFTS_EDIT } from '@nexus/factory-domain/product/drafts/permissions'
import type { ProtectionGroup } from '@nexus/factory-domain/product/styles/protects-by-name'
import { SAY_LEFT, type SayLeft } from '@nexus/factory-domain/product/styles/say-protection'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import type { Translate } from '../../lib/i18n/messages'
import type { Said, SaidBack } from './api'

/** "Does it protect the rider?": what the press says. Pure. */
export const SAY_PROTECTION_NS = 'say-protection'

/** Who may edit a product (or its draft) answers for it; the server asks again, for each product. */
export const maySayProtection = (permissions: readonly string[]): boolean => permissions.includes(PRODUCT_STYLES_MANAGE) || permissions.includes(PRODUCT_DRAFTS_EDIT)

/** Only riding clothing and what is surely harmless is ticked by itself among many: a protector, a word nobody knows, or a "no" that was said too fast, is looked at first. */
export const untickedAtFirst = (products: readonly { readonly id: string; readonly group: ProtectionGroup; readonly saidNo?: boolean }[]): ReadonlySet<string> =>
  new Set(products.length > 1 ? products.filter((product) => product.group === 'PROTECTS' || product.group === 'UNSURE' || product.saidNo === true).map((product) => product.id) : [])

const NAMED = 3
const names = (rows: readonly { readonly name: string }[], t: Translate): string =>
  rows.length <= NAMED ? rows.map((row) => row.name).join(', ') : t('more', { names: rows.slice(0, NAMED).map((row) => row.name).join(', '), count: rows.length - NAMED })

/** What was said, and which products stay open and why. */
export function saidWords(answer: Said, protects: boolean, t: Translate): string {
  const { said, left } = answer
  const done = said.length === 0 ? [] : [t(protects ? 'said.yes' : 'said.no', { count: said.length, name: said[0]!.name })]
  const open = SAY_LEFT.flatMap((because: SayLeft) => {
    const rows = left.filter((row) => row.because === because)
    return rows.length === 0 ? [] : [t(`left.${because}`, { names: names(rows, t) })]
  })
  return [...done, ...open].join(' ')
}
/** After an Undo: which questions are open again; for which the "no" from before stands again (the product counts as not protective, and waits for a look); and which it could not reach. */
export function undoneWords({ open, stands, kept }: SaidBack, t: Translate): string {
  const words = [
    ...(open.length > 0 && kept.length === 0 ? [t('undone', { count: open.length })] : []),
    ...(open.length > 0 && kept.length > 0 ? [t('undoneSome', { names: names(kept, t) })] : []),
    ...(stands.length > 0 ? [t('stands', { count: stands.length, names: names(stands, t) })] : []),
    ...(open.length === 0 && kept.length > 0 ? [t('undoneNot', { names: names(kept, t) })] : []),
  ]
  return words.join(' ')
}
