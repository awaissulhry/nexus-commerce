import { sizeInCsv, sizeShown, type SizeLocale } from '@nexus/factory-domain/product/sizes/shown'

/** The language the page stands in. A page is filled in the browser; on the server only the frame is drawn, and it says no size. */
const pageLocale = (): SizeLocale => {
  const lang = typeof document === 'undefined' ? 'it' : (document.documentElement?.lang ?? 'it').slice(0, 2)
  return lang === 'en' || lang === 'ur' ? lang : 'it'
}

/**
 * A size that a page SHOWS, as the shop writes it: "39-42", never the code 39_42 (factory-domain product/sizes/shown). A sentence (`t('…', { size })`)
 * does it by itself. A key, an address, what is compared and what is sent to the server keep the code.
 */
export const sized = <Value extends string | null | undefined>(value: Value): Value => sizeShown(value, pageLocale())

/** The size's own column in a file that somebody takes away: no spreadsheet makes a date of "6-8". */
export const sizedCsv = <Value extends string | null | undefined>(value: Value): Value => (typeof value === 'string' ? (sizeInCsv(sized(value)) as Value) : value)
