import { escapeHtml } from './footer'

/**
 * How every mail looks: one font and margins, one button with words for its link, and the address of that link small below (for who cannot
 * press it, or wants to read where it goes). Every character is escaped; a link is the caller's, checked before (./footer safeUrl). Pure.
 */

export const mailPage = (inner: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222222">${inner}</body></html>`

export const mailText = (text: string): string => `<p style="margin:0 0 12px">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`

const button = (url: string, label: string): string =>
  `<p style="margin:16px 0 8px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#1f4e79;color:#ffffff;text-decoration:none;border-radius:4px">${escapeHtml(label)}</a></p>`

const address = (url: string): string => `<p style="margin:0 0 12px;font-size:12px;color:#666666;word-break:break-all">${escapeHtml(url)}</p>`

/** The link of a mail: its button, and its address small below. */
export const mailLink = (url: string, label: string): string => button(url, label) + address(url)

const siteOf = (value: string): string | null => {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

/** "Answer in the portal: https://…": the words of the button are the line's own. A list's row ("- …") is no button. */
const NAMED_LINK = /^(?!-\s)([^:]{1,60}?)\s?:\s(https?:\/\/\S+)$/

/**
 * A mail's words as HTML: a paragraph at each blank line. A line that is only a link of our own site (`site`: any address of it), or some words
 * and that link, becomes the mail's button; a link of any other site stays words, so nobody can put a button of theirs into our mail.
 */
export function mailWords(body: string, link: { readonly site: string; readonly label: string } | null): string {
  const own = link ? siteOf(link.site) : null
  const linkIn = (line: string): { readonly url: string; readonly label: string } | null => {
    if (!link || own === null) return null
    const named = NAMED_LINK.exec(line.trim())
    const url = named ? named[2]! : line.trim()
    return /^https?:\/\/\S+$/.test(url) && siteOf(url) === own ? { url, label: named ? named[1]! : link.label } : null
  }
  return body
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const out: string[] = []
      let words: string[] = []
      const flush = (): void => {
        if (words.length > 0) out.push(mailText(words.join('\n')))
        words = []
      }
      for (const line of part.split('\n')) {
        const found = linkIn(line)
        if (found) {
          flush()
          out.push(mailLink(found.url, found.label))
        } else words.push(line)
      }
      flush()
      return out.join('')
    })
    .join('')
}
