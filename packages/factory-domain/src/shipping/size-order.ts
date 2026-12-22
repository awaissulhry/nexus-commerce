/**
 * The order sizes stand in on a box's label and on its page: the style's own size range (Style.sizes), a size the range does not
 * name (or no size) after it, by its name with numbers as numbers.
 */
export function bySizeRange(range: readonly string[]): (a: string | null, b: string | null) => number {
  const place = (size: string | null): number => (size === null || range.indexOf(size) === -1 ? range.length : range.indexOf(size))
  return (a, b) => place(a) - place(b) || (a ?? '').localeCompare(b ?? '', 'en', { numeric: true })
}
