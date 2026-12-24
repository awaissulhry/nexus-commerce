/**
 * What a buyer reads in a text that holds HTML: the words, on one line (2026-12-24).
 *
 * A description cell drew its first tags, "<p><strong>Gia…", so thirteen rows said the same nothing. Only the DRAWING
 * changes: the editor, the copy, the length count and the stored value stay the HTML.
 */
const TAG = /<\/?[a-z][^<>]*>/i
/** The words of the entities a description editor writes; any other stays as it is typed. */
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' }
/** A cell shows one line: a page of text is not read for it. */
const LOOK_AT = 1200

export function htmlHasTags(value: unknown): value is string {
  return typeof value === 'string' && TAG.test(value)
}

export function wordsOfHtml(html: string): string {
  return html.slice(0, LOOK_AT)
    .replace(/<(style|script)\b[\s\S]*?(<\/\1>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    // A tag cut in two by the limit goes too.
    .replace(/<\/?(strong|b|em|i|u|span|a|small|sup|sub|font)\b[^<>]*>/gi, '')
    .replace(/<\/?[a-z][^<>]*(>|$)/gi, ' ')
    .replace(/&(#39|[a-z]+);/gi, (all, name: string) => ENTITY[name.toLowerCase()] ?? all)
    .replace(/\s+/g, ' ')
    .trim()
}
