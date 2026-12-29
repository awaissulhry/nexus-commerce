/**
 * The page tests run without a browser. This is just enough of its DOMParser for plain, closed marks: `cleanHtml` and the
 * fields that use it can then be tested. It is no judge of strange HTML: only a real browser is.
 */
const VOID = new Set(['BR', 'IMG', 'HR'])
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

class TinyNode {
  childNodes: Array<TinyNode | string> = []
  parentNode: TinyNode | null = null
  constructor(public tagName: string, public map: Record<string, string> = {}) {}
  get children() { return this.childNodes.filter((n): n is TinyNode => n instanceof TinyNode) }
  get firstChild() { return this.childNodes[0] }
  get attributes() { return Object.keys(this.map).map((name) => ({ name })) }
  getAttribute(name: string) { return this.map[name] ?? null }
  setAttribute(name: string, value: string) { this.map[name] = value }
  removeAttribute(name: string) { delete this.map[name] }
  removeChild(node: TinyNode | string) { this.childNodes.splice(this.childNodes.indexOf(node), 1) }
  add(node: TinyNode | string) { if (node instanceof TinyNode) node.parentNode = this; this.childNodes.push(node) }
  insertBefore(node: TinyNode | string, before: TinyNode) {
    if (node instanceof TinyNode) { node.parentNode?.removeChild(node); node.parentNode = this }
    else before.removeChild(node)
    this.childNodes.splice(this.childNodes.indexOf(before), 0, node)
  }
  get textContent(): string { return this.childNodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('') }
  get innerHTML(): string {
    return this.childNodes.map((n) => {
      if (typeof n === 'string') return esc(n)
      const tag = n.tagName.toLowerCase()
      const attrs = Object.entries(n.map).map(([k, v]) => ` ${k}="${v}"`).join('')
      return VOID.has(n.tagName) ? `<${tag}${attrs}>` : `<${tag}${attrs}>${n.innerHTML}</${tag}>`
    }).join('')
  }
}

export class TinyDOMParser {
  parseFromString(html: string) {
    const body = new TinyNode('BODY')
    let at = body
    for (const [token, close, tag, attrs] of html.replace(/^<body>|<\/body>$/g, '').matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>|[^<]+/gi)) {
      if (!tag) { at.add(token.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')); continue }
      if (close) { at = at.parentNode ?? body; continue }
      const node = new TinyNode(tag.toUpperCase(), Object.fromEntries([...attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1].toLowerCase(), m[2] ?? ''])))
      at.add(node)
      if (!VOID.has(node.tagName)) at = node
    }
    return { body }
  }
}

/** An element whose `innerHTML` reads back the way a browser writes it (`<br/>` → `<br>`). */
export class TinyElement {
  private body = new TinyNode('BODY')
  get innerHTML() { return this.body.innerHTML }
  set innerHTML(html: string) { this.body = new TinyDOMParser().parseFromString(html).body }
  get innerText() { return this.body.textContent }
  focus() {}
}
