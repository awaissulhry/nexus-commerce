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

/** A link as it goes into a mail: the address the browser reads, never the typed text; null: not an http(s) address. */
const readAs = (value: string): string | null => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/** "Answer in the portal: https://…": the words of the button are the line's own. A list's row ("- …") is no button. */
const NAMED_LINK = /^(?!-\s)([^:]{1,60}?)\s?:\s(https?:\/\/\S+)$/

/**
 * A mail's words as HTML: a paragraph at each blank line. The line that is the mail's OWN link (`link.url`: the sender made it), or some words
 * and that link, becomes the mail's button. Every other link in the words stays words, also one of our own site: nobody can put a button of
 * theirs into our mail.
 */
export function mailWords(body: string, link: { readonly url: string; readonly label: string } | null): string {
  const own = link ? readAs(link.url) : null
  const linkIn = (line: string): { readonly label: string } | null => {
    if (!link || own === null) return null
    const named = NAMED_LINK.exec(line.trim())
    return (named ? named[2]! : line.trim()) === link.url.trim() ? { label: named ? named[1]! : link.label } : null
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
          out.push(mailLink(own!, found.label))
        } else words.push(line)
      }
      flush()
      return out.join('')
    })
    .join('')
}
