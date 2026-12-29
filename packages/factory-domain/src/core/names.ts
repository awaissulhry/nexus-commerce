/**
 * A name put into a sentence. Many company names end in a dot ("Made-up Works S.r.l."): at the end of a sentence that dot is the sentence's too, so a reader
 * never meets two. (The web's own words do the same in lib/i18n/messages interpolate.)
 */
export function nameIn(text: string, key: string, name: string): string {
  return text.replace(new RegExp(`\\{${key}\\}(\\.(?!\\.))?`, 'g'), (_whole, dot: string | undefined) => `${name}${dot && !name.endsWith('.') ? dot : ''}`)
}
