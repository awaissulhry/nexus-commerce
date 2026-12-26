/**
 * Text with marks (bold, lists, links), ready to stand IN the page. Shown text is cleaned like saved text: a text can come
 * from a sheet, a file or a channel, so what is stored is not what may stand in the page. `clean-html.vitest.test.ts` finds a
 * place that puts stored text into the page without it.
 *
 * It is a list of what may stay, not of what must go: an unknown element gives its words and goes, every attribute that is
 * not on the list goes, a link stays only with http, https or mailto. `takenOut` says what goes, so that no field drops a
 * picture without a word. A text with a design of its own (an eBay page) does not come through here: it is shown in a frame
 * with `sandbox=""`.
 */

/** Elements a marketplace description may carry. Anything else is unwrapped, not deleted. */
const ALLOWED = new Set([
  'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'UL', 'OL', 'LI', 'A', 'H3', 'H4', 'H5', 'SPAN', 'DIV',
])
/** The only attributes that survive, per element. */
const ALLOWED_ATTRS: Record<string, Set<string>> = {
  A: new Set(['href', 'title', 'target', 'rel']),
}
/** Their inside is not words: it goes with the element. */
const NOT_WORDS = new Set(['SCRIPT', 'STYLE', 'TITLE', 'TEMPLATE', 'SVG', 'MATH'])
/** Parts of a table or a picture: the table or the picture is said, not each part. */
const PART_OF = new Set(['THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'COLGROUP', 'COL', 'PICTURE', 'SOURCE'])
/** Nobody sees it when these go. */
const UNSEEN = /^(data-|aria-|item|xmlns)|^(id|name|role|lang|rel|target)$/
export const SAFE_HREF = /^(https?:|mailto:)/i

export interface TakenOut { pictures: number; tables: number; videos: number; links: number; styles: boolean; code: boolean; marks: string[] }

/** Read with DOMParser: its document is never on screen and loads and runs nothing. Without one (the server) every mark is shown as it is typed. */
function clean(html: string): { html: string; out: TakenOut } {
  const out: TakenOut = { pictures: 0, tables: 0, videos: 0, links: 0, styles: false, code: false, marks: [] }
  if (typeof DOMParser === 'undefined') return { html: html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), out }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')

  const goes = (tag: string) => {
    if (tag === 'IMG' || tag === 'SVG') out.pictures += 1
    else if (tag === 'TABLE') out.tables += 1
    else if (['VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED'].includes(tag)) out.videos += 1
    else if (['STYLE', 'FONT', 'CENTER'].includes(tag)) out.styles = true
    else if (tag === 'SCRIPT') out.code = true
    else if (!PART_OF.has(tag) && !out.marks.includes(tag.toLowerCase())) out.marks.push(tag.toLowerCase())
  }

  const walk = (node: Element) => {
    const tag = node.tagName.toUpperCase()
    if (NOT_WORDS.has(tag)) { goes(tag); node.parentNode?.removeChild(node); return }
    // Snapshot the children: unwrapping mutates the live list underneath the loop.
    for (const child of Array.from(node.children)) walk(child)

    if (!ALLOWED.has(node.tagName)) {
      goes(tag)
      // Unwrap rather than remove — the operator's TEXT is not the thing being rejected, the
      // markup around it is. Deleting the node would silently eat a paragraph of copy.
      const parent = node.parentNode
      if (parent) {
        while (node.firstChild) parent.insertBefore(node.firstChild, node)
        parent.removeChild(node)
      }
      return
    }

    const allowed = ALLOWED_ATTRS[node.tagName]
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase()
      if (allowed?.has(name)) continue
      if (name.startsWith('on')) out.code = true
      else if (!UNSEEN.test(name)) out.styles = true
      node.removeAttribute(attr.name)
    }
    if (node.tagName === 'A') {
      const href = node.getAttribute('href')
      if (href !== null && !SAFE_HREF.test(href)) { out.links += 1; node.removeAttribute('href') }
      // An external link opened by the operator must not hand the opener to the target.
      if (node.getAttribute('target') === '_blank') node.setAttribute('rel', 'noopener noreferrer')
    }
  }

  for (const child of Array.from(doc.body.children)) walk(child)
  return { html: doc.body.innerHTML, out }
}

export const cleanHtml = (html: string): string => clean(html).html

/** What `cleanHtml` takes out of this text, in words: "1 picture and 2 tables", and whether that is one thing. Null = nothing. */
export function takenOut(html: string): { words: string; one: boolean } | null {
  const { out } = clean(html)
  const n = (count: number, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : [])
  const parts = [
    ...n(out.pictures, 'picture', 'pictures'), ...n(out.tables, 'table', 'tables'), ...n(out.videos, 'video or frame', 'videos or frames'),
    ...n(out.links, 'link that is not a full web address', 'links that are not full web addresses'),
    ...(out.styles ? ['styles (colours, sizes, places)'] : []), ...(out.code ? ['program code'] : []),
    ...(out.marks.length ? [`other marks (${out.marks.join(', ')})`] : []),
  ]
  if (!parts.length) return null
  const one = parts.length === 1 && !out.styles && !out.marks.length && out.pictures + out.tables + out.videos + out.links <= 1
  return { words: parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`, one }
}

/** A text with its own design as a page of its own, for `<iframe sandbox="" srcDoc={…}>`: white like the page of the shop, and never outside its frame. */
export const framedHtml = (html: string): string =>
  '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:16px;font:14px/1.5 Arial,Helvetica,sans-serif;color:#111827;background:#fff}img{max-width:100%}</style></head>'
  + `<body>${html}</body></html>`
