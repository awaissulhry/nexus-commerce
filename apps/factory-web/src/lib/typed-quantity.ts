import type { Locale } from './i18n/locales'

/**
 * A quantity a person types, read in either language's way: "12,5" and "12.5", "1.250,5" and "1,250.5". One mark with exactly three digits after it
 * ("1,250") is a thousand and more on one page and one and a quarter on another: it is never guessed (`readTwoWays`), as with a price (./typed-price).
 */
const ONE_MARK = /^[1-9]\d{0,2}[.,]\d{3}$/

/** How to write each of the two numbers it could be, with its sign where it has one; null: it can only be one. */
export function readTwoWays(text: string): { readonly small: string; readonly large: string } | null {
  const typed = text.trim().replace(/\s+/g, '')
  return ONE_MARK.test(typed.replace(/^[-+]/, '')) ? { small: `${typed}0`, large: typed.replace(/[.,]/, '') } : null
}

/** What a window says of it (the words are the shell's, which every office page has); null: it can only be one number. */
export const twoWaysPhrase = (text: string): { readonly key: string; readonly params: { readonly small: string; readonly large: string } } | null => {
  const two = readTwoWays(text)
  return two && { key: 'shell:typed.twoWays', params: two }
}

/** The quantity as the server takes it (at most four decimals, or as many as said: a cost has six); null: it is none, or it could be two. */
export function readQuantity(text: string, places = 4): string | null {
  const typed = text.trim().replace(/\s+/g, '')
  if (ONE_MARK.test(typed)) return null
  const grouped = /^([1-9]\d{0,2})((?:([.,])\d{3})+)(?:([.,])(\d+))?$/.exec(typed)
  if (grouped && grouped[3] !== grouped[4] && (grouped[5] ?? '').length <= places) {
    const marks = new Set(grouped[2]!.replace(/\d/g, ''))
    if (marks.size === 1) return `${grouped[1]}${grouped[2]!.replace(/[.,]/g, '')}${grouped[5] ? `.${grouped[5]}` : ''}`
  }
  const plain = /^\d{1,12}(?:[.,](\d+))?$/.exec(typed)
  return plain && (plain[1] ?? '').length <= places ? typed.replace(',', '.') : null
}

/** A stored quantity as a field shows it: no mark for thousands, no zeros behind, the language's own decimal mark; one with three decimals gets a fourth, so it can be read back. */
export function quantityInField(value: string | null | undefined, locale: Locale): string {
  const stored = (value ?? '').trim()
  if (stored === '') return ''
  const [whole = '', fraction = ''] = stored.split('.')
  const kept = fraction.replace(/0+$/, '')
  if (kept === '') return whole
  const text = `${whole}${locale === 'it' ? ',' : '.'}${kept}`
  return ONE_MARK.test(text) ? `${text}0` : text
}
