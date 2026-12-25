/** Change history › Product events: what stands in an event, as words of a person. Pure. */
import { fieldName, fieldWords, MONEY_FIELD, valueWords } from './history-words.js'

export interface EventFact { label: string; value: string }
/** Numbers and marks of the machine, or a secret: never shown. */
const NOT_SHOWN = /Id$|^id$|password|token|secret/i
/** Where a change of photos came from: the code writes a short name. */
const FROM: Record<string, string> = { 'alt-text': 'The words for a photo', remove: 'Photos taken away', restore: 'Photos put back', upload: 'Photos added', reorder: 'A new order' }
const LABELS: Record<string, string> = { restoredTo: 'Put back to', generatedVariants: 'Variations made', variationAxes: 'Variations by', previousVariationAxes: 'Before', familyId: 'Family', isPrimary: 'Main photo', file: 'File', followMasterPrice: 'Price of the product', followMasterTitle: 'Title of the product', followMasterQuantity: 'Stock of the product', followMasterDescription: 'Description of the product', followMasterBulletPoints: 'Bullet points of the product' }
const KIND: Record<string, string> = { single: 'One product', parent: 'With variations', variant: 'A variation' }
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

export function eventFacts(data: unknown, seesMoney: boolean): EventFact[] {
  const shown = (key: string) => !NOT_SHOWN.test(key) && (seesMoney || !MONEY_FIELD.test(key))
  return Object.entries(bag(data)).flatMap(([key, value]): EventFact[] => {
    if (value === null || value === '' || key === 'restored' || !shown(key)) return []
    if (key === 'fields' && Array.isArray(value)) {
      // Names alone: one line. A name with its new value (a change of many products): a line each.
      const names = value.filter((v): v is string => typeof v === 'string')
      const lines = value.map(bag).filter((v) => typeof v.field === 'string' && shown(v.field)).map((v) => ({ label: fieldName(v.field as string), value: fieldWords(v.field as string, v.value) ?? 'empty' }))
      return [...(names.length ? [{ label: 'Changed', value: names.map(fieldName).join(', ') }] : []), ...lines]
    }
    if (key === 'source' && typeof value === 'string') return FROM[value] ? [{ label: 'What', value: FROM[value] }] : []
    if (key === 'kind' && typeof value === 'string') return [{ label: 'Kind', value: KIND[value] ?? fieldName(value) }]
    const inside = Object.entries(bag(value)).filter(([k]) => shown(k))
    return [{ label: LABELS[key] ?? fieldName(key), value: inside.length ? inside.map(([k, v]) => `${fieldName(k)} ${valueWords(v) ?? 'empty'}`).join(', ').slice(0, 200) : fieldWords(key, value) ?? 'empty' }]
  }).slice(0, 12)
}
