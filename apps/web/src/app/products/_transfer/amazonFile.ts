/** Amazon's own Excel file as a choice of Export: which of the kept templates can write it. Pure. */
import type { MappingSetSummary } from '@nexus/shared/channel-mapping'

export type AmazonForm = Pick<MappingSetSummary, 'id' | 'channel' | 'marketplace' | 'formKind' | 'formKey' | 'status' | 'version'>
/** The templates in use, one per kind of product and country. */
export const amazonForms = <T extends AmazonForm>(sets: readonly T[]) => sets.filter((s) => s.channel === 'AMAZON' && s.formKind === 'AMAZON_TEMPLATE' && s.status === 'ACTIVE').sort((a, b) => a.marketplace.localeCompare(b.marketplace) || a.formKey.localeCompare(b.formKey))
export const formWords = (f: Pick<AmazonForm, 'marketplace' | 'formKey'>) => `Amazon ${f.marketplace} · ${f.formKey.split('+').map((w) => w.charAt(0) + w.slice(1).toLowerCase().replace(/_/g, ' ')).join(', ')}`
/** The country on screen first; with one template there is nothing to choose. */
export const firstForm = <T extends AmazonForm>(forms: readonly T[], market: string) => forms.find((f) => f.marketplace === market)?.id ?? ''
/** Said beside the choice, before the click: an empty stock cell in this file changes nothing at Amazon. */
export const STOCK_LEFT_OUT = 'Stock is not in this file: Amazon keeps its own numbers. Nexus sends nothing; you upload the file in Seller Central.'
export function amazonBlocker(forms: readonly AmazonForm[] | null, form: string, skus: readonly string[]): string | null {
  if (!forms) return 'One moment…'
  if (!forms.length) return 'Nexus has no template of Amazon yet. Upload it once.'
  if (!form) return 'Choose the template.'
  return skus.length ? null : 'Choose at least one product.'
}
