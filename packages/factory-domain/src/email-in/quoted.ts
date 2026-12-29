/**
 * An answer quotes the mail it answers, and stands in the conversation, where everybody of the customer reads it. A mail that said more than its
 * message (its sums) would bring them there so: in what is quoted, the figures only the mail named are left out. What the writer says above it stays,
 * and a mail that quotes none of ours is not touched. Programs quote with ">", in a blockquote or with nothing at all, so our own words say where it begins.
 */
export interface SaidTwice {
  readonly inTheChat: string
  readonly inTheMail: string
  /** The mail names it as the one it answers: it is looked through as a whole when our words are not found in it. */
  readonly answered: boolean
}

const FIGURE = /\d(?:[\d.,]*\d)?/g
/** Between two words of ours: anything but a letter (a space, a broken line with its ">"), a sign written as html, or a tag. */
const GAP = String.raw`(?:[^\p{L}<&]|&(?:[a-z]+;)?|<[^<>]*>)+`
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/** Our own words that begin it: the first line, and what stands before a figure (three words or more). */
function beginnings(mail: string, figures: ReadonlySet<string>): string[][] {
  const lines = mail.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  const before = lines.flatMap((line) => [...line.matchAll(FIGURE)].filter((match) => figures.has(match[0])).slice(0, 1).map((match) => line.slice(0, match.index).replace(/\S*$/, '')))
  return [lines[0] ?? '', ...before.filter((text) => text.trim().split(/\s+/).length >= 3)].map((text) => text.match(/\p{L}+/gu) ?? []).filter((words) => words.length > 0)
}

export function withoutQuotedSums(text: string, mails: readonly SaidTwice[]): string {
  let out = text
  for (const mail of mails) {
    const known = new Set(mail.inTheChat.match(FIGURE) ?? [])
    const figures = new Set((mail.inTheMail.match(FIGURE) ?? []).filter((figure) => !known.has(figure)))
    if (figures.size === 0) continue
    const found = beginnings(mail.inTheMail, figures).map((words) => out.search(new RegExp(words.join(GAP), 'u'))).filter((index) => index >= 0)
    if (found.length === 0 && !mail.answered) continue
    const start = found.length === 0 ? 0 : Math.min(...found)
    const pattern = new RegExp(`(?<![\\d.,])(?:${[...figures].sort((a, b) => b.length - a.length).map(escaped).join('|')})(?!\\d|[.,]\\d)`, 'g')
    out = out.slice(0, start) + out.slice(start).replace(pattern, '…')
  }
  return out
}
