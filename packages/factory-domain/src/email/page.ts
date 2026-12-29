import { escapeHtml } from './footer'

/**
 * How every mail looks, on a phone, in a web page and in the dark: one font and margins, one button with words for its link, and the address of that
 * link small below (for who cannot press it, or wants to read where it goes). Every character is escaped; a link is the caller's, checked before
 * (./footer safeUrl). Pure.
 *
 * What a mail program may do to it: throw the style sheet away (then the styles on each element hold: dark letters on OUR white ground), or make its own
 * page dark and leave our colours (the same ground holds). A program that asks for the dark gets the dark colours of the style sheet.
 */
const DARK =
  '@media (prefers-color-scheme:dark){body,.m-page{background:#1b1d21!important;color:#e8eaed!important}.m-small,.m-small a{color:#b3b8bf!important}' +
  '.m-line{border-color:#44484d!important}.m-page a{color:#9cc2ff}.m-page a.m-way{color:#9cc2ff!important}.m-page a.m-button{background:#9cc2ff!important;color:#10233f!important}}'

export const mailPage = (inner: string): string =>
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">' +
  `<meta name="supported-color-schemes" content="light dark"><style>${DARK}</style></head><body style="margin:0;padding:0;background:#ffffff;color:#222222">` +
  '<div class="m-page" style="max-width:600px;padding:16px;background:#ffffff;color:#222222;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;overflow-wrap:break-word;word-break:break-word">' +
  `${inner}</div></body></html>`

/** What is read as one thing stays on one line: a sum and its currency, a number and its %. */
const together = (escaped: string): string =>
  escaped
    .replace(/(€|£|\$|\b(?:EUR|USD|GBP|CHF)) (?=[-−]?\d)/g, '$1\u00a0')
    .replace(/(\d) (?=(?:€|£|%|(?:EUR|USD|GBP|CHF)\b))/g, '$1\u00a0')

/** A link as it goes into a mail: the address the browser reads, never the typed text; null: not an http(s) address. */
const readAs = (value: string): string | null => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

const LIST_ROW = /^[-•] (.+)$/
/** A row of a list that is a way of its own ("QT-0142: https://…"), when its address is one the sender made (`ways`): 44 px high for a finger. */
const listRow = (row: string, ways: readonly string[]): string => {
  const named = /^(.+): (https?:\/\/\S+)$/.exec(row)
  const url = named && ways.includes(named[2]!) ? readAs(named[2]!) : null
  return url
    ? `<li style="margin:0"><a class="m-way" href="${escapeHtml(url)}" style="display:inline-block;padding:10px 0;color:#1f4e79">${together(escapeHtml(named![1]!))}</a></li>`
    : `<li style="margin:0 0 4px">${together(escapeHtml(row))}</li>`
}

/** A paragraph; its lines that begin with "- " or "• " stand as a list. */
export function mailText(text: string, ways: readonly string[] = []): string {
  const out: string[] = []
  let words: string[] = []
  let rows: string[] = []
  const flush = (before: boolean): void => {
    if (words.length > 0) out.push(`<p style="margin:0 0 ${before ? 4 : 12}px">${together(escapeHtml(words.join('\n'))).replace(/\n/g, '<br>')}</p>`)
    // Rows that are links have no dot: it would stand beside the last line of a long one.
    const links = ways.length > 0 && rows.some((row) => ways.some((way) => row.endsWith(`: ${way}`)))
    if (rows.length > 0) out.push(`<ul style="margin:0 0 12px;${links ? 'padding:0;list-style:none' : 'padding-left:20px'}">${rows.map((row) => listRow(row, ways)).join('')}</ul>`)
    words = []
    rows = []
  }
  for (const line of text.split('\n')) {
    const row = LIST_ROW.exec(line)
    if (row && rows.length === 0) {
      const lead = words
      if (lead.length > 0) flush(true)
      rows = [row[1]!]
    } else if (row) rows.push(row[1]!)
    else {
      if (rows.length > 0) flush(false)
      words.push(line)
    }
  }
  flush(false)
  return out.join('')
}

/** Words beside the matter: why this mail came, how to stop it. */
export const mailSmall = (text: string, link?: { readonly url: string; readonly label: string }): string =>
  `<p class="m-small" style="margin:0 0 12px;font-size:13px;color:#5f6368">${together(escapeHtml(text))}${link ? `${text ? ' ' : ''}<a href="${escapeHtml(link.url)}" style="color:#5f6368">${escapeHtml(link.label)}</a>` : ''}</p>`

/** 50 px high: a finger needs 44. */
const button = (url: string, label: string): string =>
  `<p style="margin:16px 0 8px"><a class="m-button" href="${escapeHtml(url)}" style="display:inline-block;padding:13px 22px;background:#1f4e79;color:#ffffff;font-size:16px;line-height:24px;font-weight:bold;text-decoration:none;border-radius:6px">${escapeHtml(label)}</a></p>`

const address = (url: string): string => `<p class="m-small" style="margin:0 0 12px;font-size:12px;color:#5f6368;word-break:break-all">${escapeHtml(url)}</p>`

/** The link of a mail: its button, and its address small below. */
export const mailLink = (url: string, label: string): string => button(url, label) + address(url)


/** "Answer in the portal: https://…": the words of the button are the line's own. A list's row ("- …") is no button. */
const NAMED_LINK = /^(?!-\s)([^:]{1,60}?)\s?:\s(https?:\/\/\S+)$/

/**
 * A mail's words as HTML: a paragraph at each blank line. The line that is the mail's OWN link (`link.url`: the sender made it), or some words
 * and that link, becomes the mail's button. Every other link in the words stays words, also one of our own site: nobody can put a button of
 * theirs into our mail. `ways`: more addresses the sender made, each a row of a list (listRow).
 */
export function mailWords(body: string, link: { readonly url: string; readonly label: string } | null, ways: readonly string[] = []): string {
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
        if (words.length > 0) out.push(mailText(words.join('\n'), ways))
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

/**
 * A mail of lines, as a summary has them (an empty one parts them). The line that ends in the door's address is the one button, with the line's own
 * words; the line that ends in `stop` (change or stop this mail) stands small at the end. Both addresses are the caller's, and only those become links.
 */
export function mailLines(lines: readonly string[], at: { readonly door: string; readonly stop?: string }): string {
  const last = at.stop === undefined ? undefined : lines.find((line) => line.endsWith(`: ${at.stop}`))
  const rest = last === undefined ? lines : lines.filter((line) => line !== last)
  return mailWords(rest.join('\n'), { url: at.door, label: at.door }) + (last === undefined || readAs(at.stop!) === null ? '' : mailSmall('', { url: readAs(at.stop!)!, label: last.slice(0, -at.stop!.length - 2) }))
}
