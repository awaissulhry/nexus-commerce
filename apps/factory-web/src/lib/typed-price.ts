/**
 * gh-s1-price-parse: the ONE reader of a typed price (sales quotes and orders, pricelists, customer terms, inquiries, finance
 * invoices); before, three copies, two of them read "1.500" as 1.50.
 * A typed price in either language's way ("450,50" or "450.50", "1.250,50" or "1,250.50", "1.500.000") as the API takes it; null
 * when it is not one. ONE separator with exactly three digits after it and one to three non-zero-led
 * digits before it ("1.500", "1,500") means 1500 in one language and 1.5 in the other: it is refused (null, the box's own words say
 * how to type it), never read as the smaller amount. Two kinds of separator: the last one is the decimal mark, the other groups
 * thousands; one kind used twice or more groups thousands. Groups are always three digits.
 */
export function parsePrice(text: string): string | null {
  const trimmed = text.trim().replace(/\s/g, '').replace(/^€/, '').replace(/€$/, '')
  if (trimmed === '') return null
  const marks = trimmed.replace(/\d/g, '')
  let normalised: string
  if (marks === '') normalised = trimmed
  else if (/^[.,]$/.test(marks)) {
    // One separator: a decimal mark, unless it reads as a thousands group too (then it can mean two amounts).
    if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(trimmed)) return null
    normalised = trimmed.replace(',', '.')
  } else {
    const last = marks.at(-1)!
    const other = last === '.' ? ',' : '.'
    // One kind used twice or more: every mark groups thousands, no decimals. Both kinds: the last mark is the decimal one.
    const oneKind = !marks.includes(other)
    const cut = trimmed.lastIndexOf(last)
    const whole = oneKind ? trimmed : trimmed.slice(0, cut)
    const fraction = oneKind ? null : trimmed.slice(cut + 1)
    const groupMark = oneKind ? last : other
    if (!new RegExp(`^[1-9]\\d{0,2}(\\${groupMark}\\d{3})+$`).test(whole)) return null
    normalised = whole.split(groupMark).join('') + (fraction === null ? '' : `.${fraction}`)
  }
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(normalised)) return null
  return normalised
}
