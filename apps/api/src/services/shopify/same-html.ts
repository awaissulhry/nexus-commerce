/**
 * Is this description still the one we sent? Shopify keeps a description in its own spelling (`&` as `&amp;`, `<br />` as `<br>`, other white
 * space) and may take markup out, so the signs alone never tell. Two questions, pure:
 *   `sameHtml`   the same markup and the same words: nothing to send;
 *   `sameWords`  the words a buyer reads are the same: enough to call a description that Shopify just took "arrived".
 */
const SIGNS: Readonly<Record<string, string>> = { '&nbsp;': ' ', '&#160;': ' ', '&quot;': '"', '&#34;': '"', '&#39;': "'", '&#x27;': "'", '&apos;': "'", '&amp;': '&' }
const plain = (html: string) => html.replace(/&(?:nbsp|#160|quot|#34|#39|#x27|apos|amp);/gi, (sign) => SIGNS[sign.toLowerCase()]).replace(/\u00a0/g, ' ')
const tidy = (html: string | null | undefined) => plain(html ?? '').replace(/\s+/g, ' ').replace(/\s*(<[^>]+>)\s*/g, '$1').replace(/<br ?\/?>/gi, '<br>').trim()
export const sameHtml = (a: string | null | undefined, b: string | null | undefined): boolean => tidy(a) === tidy(b)

/** Tags inside a sentence: a link or a bold word takes no space of its own. */
const INLINE = /<\/?(?:a|abbr|b|bdi|bdo|big|cite|code|del|dfn|em|font|i|ins|kbd|label|mark|q|s|small|span|strike|strong|sub|sup|time|tt|u|var|wbr)(?:\s[^>]*)?>/gi
/** The words of a description, as a person reads them: no tags, one space between two parts. */
export const htmlWords = (html: string | null | undefined): string =>
  plain((html ?? '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(INLINE, '').replace(/<[^>]+>/g, ' ')).replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim()
export const sameWords = (a: string | null | undefined, b: string | null | undefined): boolean => htmlWords(a) === htmlWords(b)
