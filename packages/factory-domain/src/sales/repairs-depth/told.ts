import { customerNumberOf, type CustomerNumberKind } from '../customer-numbers'

/** What was done to a garment that goes back to its customer. */
export type RepairDone = 'REPAIRED' | 'ALTERED' | 'AS_IT_WAS'

/** The part of the sentence that says what was done and how it goes; `params` as the notice keeps them ({done, fetched, carrier}). */
export function repairBackWords(params: unknown, locale: 'en' | 'it'): string {
  const values = params !== null && typeof params === 'object' ? (params as Record<string, unknown>) : {}
  const done = values.done === 'ALTERED' || values.done === 'AS_IT_WAS' ? values.done : 'REPAIRED'
  const carrier = typeof values.carrier === 'string' && values.carrier.trim() !== '' ? values.carrier.trim() : null
  if (locale === 'it') {
    const what = { REPAIRED: 'riparazione finita', ALTERED: 'modifica finita', AS_IT_WAS: 'senza riparazione' }[done]
    return values.fetched === true ? `${what}, il capo è stato consegnato a voi o al vostro corriere` : `${what}, il capo è in viaggio verso di voi${carrier ? ` con ${carrier}` : ''}`
  }
  const what = { REPAIRED: 'repaired', ALTERED: 'altered', AS_IT_WAS: 'not repaired' }[done]
  return values.fetched === true ? `${what}, and handed over to you or your courier` : `${what}, and on its way back to you${carrier ? ` with ${carrier}` : ''}`
}

/** The garment as its customer names it: its product by the name of their language when they may read it, and their own number of the return or complaint it came with. Never ours. */
export function garmentToldAs(facts: { readonly style: { readonly en: string; readonly it: string } | null; readonly of: { readonly kind: CustomerNumberKind; readonly seq: number | null } | null }): { readonly en: string; readonly it: string } {
  const own = facts.of ? customerNumberOf(facts.of.kind, facts.of.seq) : null
  const say = (locale: 'en' | 'it', garment: string) => {
    const words = own?.words[locale]
    return `${facts.style?.[locale].trim() || garment}${words ? ` (${words.charAt(0).toLowerCase()}${words.slice(1)})` : ''}`
  }
  return { en: say('en', 'Your garment'), it: say('it', 'Il vostro capo') }
}
