/**
 * Which long text is HTML (2026-12-24). Only a description is written with paragraphs and lists for the channel; a title,
 * search keywords or care instructions are plain text, and markup in them would show to the buyer as signs. A field that
 * already holds markup is shown as such, whatever its name.
 */
export function isRichText(columnKey: string, value: unknown): boolean {
  return /description/i.test(columnKey) || (typeof value === 'string' && /<\/?[a-z][^<>]*>/i.test(value))
}
