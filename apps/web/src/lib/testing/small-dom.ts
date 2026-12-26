/**
 * A page of elements in memory, as much of one as React needs to draw a whole page and run its effects, for tests that ask "does this page
 * stand, and what does it say". It is no browser: nothing has a size, a style or a place, and a selector knows tags, classes, ids and
 * attributes. How a page looks is asked in a real browser (apps/web/e2e).
 */
type Listener = (e: unknown) => void
const SVG = 'http://www.w3.org/2000/svg', HTML = 'http://www.w3.org/1999/xhtml'

export class SmallNode {
  static readonly ELEMENT_NODE = 1; static readonly TEXT_NODE = 3
  static readonly DOCUMENT_POSITION_PRECEDING = 2; static readonly DOCUMENT_POSITION_FOLLOWING = 4; static readonly DOCUMENT_POSITION_CONTAINED_BY = 16
  parentNode: SmallNode | null = null
  childNodes: SmallNode[] = []
  private listeners = new Map<string, Set<Listener>>()
  constructor(readonly nodeType: number, readonly nodeName: string, public ownerDocument: SmallDocument | null, public nodeValue: string | null = null) {}
  get data() { return this.nodeValue } set data(v: string | null) { this.nodeValue = v }
  get parentElement() { return this.parentNode instanceof SmallElement ? this.parentNode : null }
  get firstChild(): SmallNode | null { return this.childNodes[0] ?? null } get lastChild(): SmallNode | null { return this.childNodes.at(-1) ?? null }
  private beside(by: number): SmallNode | null { const all = this.parentNode?.childNodes; return all?.[all.indexOf(this) + by] ?? null }
  get nextSibling(): SmallNode | null { return this.beside(1) } get previousSibling(): SmallNode | null { const all = this.parentNode?.childNodes, i = all ? all.indexOf(this) : 0; return i > 0 ? all![i - 1]! : null }
  get isConnected(): boolean { return this.getRootNode().nodeType === 9 }
  getRootNode(): SmallNode { return this.parentNode ? this.parentNode.getRootNode() : this }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue ?? '' : this.childNodes.map((c) => (c.nodeType === 8 ? '' : c.textContent)).join('') }
  set textContent(v: string) { if (this.nodeType === 3) this.nodeValue = v; else this.replaceChildren(...(v ? [String(v)] : [])) }
  insertBefore<T extends SmallNode>(node: T, before: SmallNode | null): T {
    if (node.nodeType === 11) { for (const c of [...node.childNodes]) this.insertBefore(c, before); return node }
    node.parentNode?.removeChild(node); node.parentNode = this
    if (before) this.childNodes.splice(this.childNodes.indexOf(before), 0, node); else this.childNodes.push(node)
    return node
  }
  appendChild<T extends SmallNode>(node: T): T { return this.insertBefore(node, null) }
  removeChild<T extends SmallNode>(node: T): T { const i = this.childNodes.indexOf(node); if (i < 0) throw new Error('not a child of this node'); this.childNodes.splice(i, 1); node.parentNode = null; return node }
  append(...xs: Array<SmallNode | string>) { for (const x of xs) this.appendChild(typeof x === 'string' ? new SmallNode(3, '#text', this.ownerDocument, x) : x) }
  prepend(...xs: Array<SmallNode | string>) { const first = this.firstChild; for (const x of xs) this.insertBefore(typeof x === 'string' ? new SmallNode(3, '#text', this.ownerDocument, x) : x, first) }
  replaceChildren(...xs: Array<SmallNode | string>) { for (const c of [...this.childNodes]) this.removeChild(c); this.append(...xs) }
  replaceWith(...xs: Array<SmallNode | string>) { const at = this.parentNode; if (!at) return; const next = this.nextSibling; at.removeChild(this); for (const x of xs) at.insertBefore(typeof x === 'string' ? new SmallNode(3, '#text', this.ownerDocument, x) : x, next) }
  remove() { this.parentNode?.removeChild(this) }
  contains(n: SmallNode | null): boolean { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false }
  compareDocumentPosition(o: SmallNode): number { if (o === this) return 0; const all: SmallNode[] = [], walk = (n: SmallNode) => { all.push(n); n.childNodes.forEach(walk) }; walk(this.getRootNode()); return all.indexOf(o) < all.indexOf(this) ? 2 : 4 }
  addEventListener(type: string, f: Listener) { const of = this.listeners.get(type) ?? new Set(); of.add(f); this.listeners.set(type, of) }
  removeEventListener(type: string, f: Listener) { this.listeners.get(type)?.delete(f) }
  /** `path`: from the element up to the page, as an event travels. */
  dispatchEvent(e: { type: string; target?: unknown; currentTarget?: unknown; cancelBubble?: boolean }): boolean {
    e.target ??= this
    for (let n: SmallNode | null = this; n && !e.cancelBubble; n = n.parentNode) { e.currentTarget = n; for (const f of [...n.listeners.get(e.type) ?? []]) f.call(n, e) }
    return true
  }
  querySelectorAll(selector: string): SmallElement[] { const out: SmallElement[] = [], walk = (n: SmallNode) => { for (const c of n.childNodes) { if (c instanceof SmallElement && c.matches(selector)) out.push(c); walk(c) } }; walk(this); return out }
  querySelector(selector: string): SmallElement | null { return this.querySelectorAll(selector)[0] ?? null }
}

/** `a.b[c="d"]` of one element. What this does not know (`:not(…)`, `:focus`) fits nothing. */
function fits(el: SmallElement, simple: string): boolean {
  if (/:/.test(simple.replace(/"[^"]*"|'[^']*'/g, ''))) return false
  const parts = simple.match(/^[\w-]+|\*|\.[\w-]+|#[\w-]+|\[[^\]]+\]/g) ?? []
  return parts.join('') === simple && parts.every((p) => {
    if (p === '*') return true
    if (p[0] === '.') return el.classList.contains(p.slice(1))
    if (p[0] === '#') return el.getAttribute('id') === p.slice(1)
    if (p[0] !== '[') return el.localName === p.toLowerCase()
    const [, name, how, , value] = /^\[([\w:-]+)(?:([*^$~|]?=)(["']?)(.*?)\3)?\]$/.exec(p) ?? [], own = name ? el.getAttribute(name) : null
    return own !== null && (!how || (how === '=' ? own === value : how === '^=' ? own.startsWith(value!) : how === '$=' ? own.endsWith(value!) : own.includes(value!)))
  })
}
const steps = (s: string) => s.trim().replace(/\s*>\s*/g, ' > ').split(/\s+(?![^[]*\])/)

export class SmallElement extends SmallNode {
  readonly attrs = new Map<string, string>()
  readonly style: Record<string, unknown> = Object.defineProperties({}, { setProperty: { value() {} }, removeProperty: { value() {} }, getPropertyValue: { value: () => '' } })
  value = ''; checked = false; disabled = false; scrollTop = 0; scrollLeft = 0; tabIndex = 0; open = false
  constructor(readonly localName: string, readonly namespaceURI: string, doc: SmallDocument) { super(1, namespaceURI === HTML ? localName.toUpperCase() : localName, doc) }
  get tagName() { return this.nodeName }
  get className() { return this.attrs.get('class') ?? '' } set className(v: string) { this.attrs.set('class', String(v)) }
  get id() { return this.attrs.get('id') ?? '' } set id(v: string) { this.attrs.set('id', v) }
  get classList() {
    const words = () => new Set(this.className.split(/\s+/).filter(Boolean)), set = (w: Set<string>) => { this.className = [...w].join(' ') }
    return { contains: (x: string) => words().has(x), add: (...xs: string[]) => { const w = words(); xs.forEach((x) => w.add(x)); set(w) }, remove: (...xs: string[]) => { const w = words(); xs.forEach((x) => w.delete(x)); set(w) }, toggle: (x: string, on?: boolean) => { const w = words(), put = on ?? !w.has(x); if (put) w.add(x); else w.delete(x); set(w); return put } }
  }
  get dataset(): Record<string, string | undefined> { const name = (k: string) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`; return new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? this.attrs.get(name(k)) : undefined), set: (_t, k, v) => { this.attrs.set(name(String(k)), String(v)); return true }, deleteProperty: (_t, k) => { this.attrs.delete(name(String(k))); return true } }) }
  getAttribute(k: string) { return this.attrs.get(k) ?? null } hasAttribute(k: string) { return this.attrs.has(k) } removeAttribute(k: string) { this.attrs.delete(k) }
  setAttribute(k: string, v: unknown) { this.attrs.set(k, String(v)) } setAttributeNS(_ns: string | null, k: string, v: unknown) { this.setAttribute(k, v) }
  toggleAttribute(k: string, on = !this.attrs.has(k)) { if (on) this.attrs.set(k, ''); else this.attrs.delete(k); return on }
  /** Of a <select>. */ get options() { return this.querySelectorAll('option') }
  get children() { return this.childNodes.filter((c): c is SmallElement => c instanceof SmallElement) } get firstElementChild() { return this.children[0] ?? null }
  set innerHTML(v: string) { this.replaceChildren(v.replace(/<[^>]*>/g, ' ')) } get innerHTML() { return this.textContent }
  matches(selector: string): boolean {
    return selector.split(/,(?![^[]*\])/).some((one) => {
      const list = steps(one), up = (el: SmallElement, i: number): boolean => {
        if (!fits(el, list[i]!)) return false
        if (i === 0) return true
        const direct = list[i - 1] === '>', next = direct ? i - 2 : i - 1
        for (let p = el.parentElement; p; p = direct ? null : p.parentElement) if (up(p, next)) return true
        return false
      }
      return up(this, list.length - 1)
    })
  }
  closest(selector: string): SmallElement | null { for (let e: SmallElement | null = this; e; e = e.parentElement) if (e.matches(selector)) return e; return null }
  cloneNode(deep?: boolean): SmallElement { const el = new SmallElement(this.localName, this.namespaceURI, this.ownerDocument!); this.attrs.forEach((v, k) => el.attrs.set(k, v)); if (deep) for (const c of this.childNodes) el.appendChild(c instanceof SmallElement ? c.cloneNode(true) : new SmallNode(c.nodeType, c.nodeName, this.ownerDocument, c.nodeValue)); return el }
  focus() { this.ownerDocument!.activeElement = this } blur() {} click() { this.dispatchEvent(new SmallEvent('click')) } select() {} scrollTo() {} scrollIntoView() {} animate() { return { finished: Promise.resolve(), cancel() {} } }
  showModal() { this.open = true } show() { this.open = true } close() { this.open = false }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 } }
  getClientRects() { return [] }
  get offsetWidth() { return 0 } get offsetHeight() { return 0 } get clientWidth() { return 0 } get clientHeight() { return 0 } get scrollWidth() { return 0 } get scrollHeight() { return 0 } get offsetParent() { return null }
}
export class SmallEvent { bubbles = true; cancelable = true; defaultPrevented = false; cancelBubble = false; button = 0; timeStamp = 0; constructor(readonly type: string, more: object = {}) { Object.assign(this, more) } preventDefault() { this.defaultPrevented = true } stopPropagation() { this.cancelBubble = true } stopImmediatePropagation() { this.cancelBubble = true } composedPath() { return [] } }

export class SmallDocument extends SmallNode {
  activeElement: SmallElement; readonly documentElement: SmallElement; readonly body: SmallElement; readonly head: SmallElement
  defaultView: unknown = null; title = ''; cookie = ''; visibilityState = 'visible'; hidden = false; readyState = 'complete'
  constructor() { super(9, '#document', null); this.documentElement = this.appendChild(this.createElement('html')); this.head = this.documentElement.appendChild(this.createElement('head')); this.body = this.documentElement.appendChild(this.createElement('body')); this.activeElement = this.body }
  createElement(tag: string) { return new SmallElement(tag.toLowerCase(), HTML, this) } createElementNS(ns: string, tag: string) { return new SmallElement(tag, ns ?? SVG, this) }
  createTextNode(t: string) { return new SmallNode(3, '#text', this, String(t)) } createComment(t: string) { return new SmallNode(8, '#comment', this, t) } createDocumentFragment() { return new SmallNode(11, '#document-fragment', this) }
  getElementById(id: string) { return this.querySelector(`#${id}`) } hasFocus() { return true } getSelection() { return null }
}

/** Puts a page into the globals of this test file. Each file of vitest runs by itself, so nothing is put back. */
export function smallPage(address: string, moved: Set<() => void> = new Set()): { document: SmallDocument; go: (href: string) => void; moved: Set<() => void> } {
  const document = new SmallDocument(), events = new SmallNode(9, '#window', null), stored = new Map<string, string>()
  let at = new URL(address)
  const go = (href: string) => { at = new URL(href, at); moved.forEach((f) => f()) }
  const storage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, String(v)) }, removeItem: (k: string) => { stored.delete(k) }, clear: () => stored.clear(), key: () => null, length: 0 }
  class Watch { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
  const more: Record<string, unknown> = {
    document, localStorage: storage, sessionStorage: storage, innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, scrollX: 0, scrollY: 0, scrollTo() {}, getSelection: () => null, open: () => null, confirm: () => false, print() {},
    location: { get href() { return at.href }, get origin() { return at.origin }, get pathname() { return at.pathname }, get search() { return at.search }, get hash() { return at.hash }, get host() { return at.host }, assign: go, replace: go, reload() {} },
    history: { state: null, length: 1, pushState: (_s: unknown, _t: string, href?: string | null) => { if (href) go(href) }, replaceState: (_s: unknown, _t: string, href?: string | null) => { if (href) go(href) }, back() {}, forward() {} },
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
    matchMedia: (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '', direction: 'ltr', fontSize: '14px' }), requestAnimationFrame: (f: (t: number) => void) => setTimeout(() => f(0), 0), cancelAnimationFrame: (n: number) => clearTimeout(n), requestIdleCallback: (f: () => void) => setTimeout(f, 0), cancelIdleCallback: (n: number) => clearTimeout(n),
    ResizeObserver: Watch, IntersectionObserver: Watch, MutationObserver: Watch, CSS: { escape: (s: string) => s, supports: () => false },
    Node: SmallNode, Element: SmallElement, HTMLElement: SmallElement, SVGElement: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, HTMLButtonElement: class {}, HTMLAnchorElement: class {}, HTMLDialogElement: class {}, HTMLIFrameElement: class {}, HTMLImageElement: class {}, HTMLCanvasElement: class {}, ShadowRoot: class {}, DocumentFragment: class {}, Text: class {},
    Event: SmallEvent, CustomEvent: SmallEvent, MouseEvent: SmallEvent, KeyboardEvent: SmallEvent, PointerEvent: SmallEvent, IS_REACT_ACT_ENVIRONMENT: true,
  }
  const put = (k: string, value: unknown) => { try { Object.defineProperty(globalThis, k, { configurable: true, writable: true, value }) } catch { /* keeps its own */ } }
  for (const [k, v] of Object.entries(more)) put(k, v)
  put('window', globalThis); put('self', globalThis); document.defaultView = globalThis
  return { document, go, moved }
}

/** What a person reads there: the words, the value of each field in brackets, and with `said` also what a pointer and a screen reader get. */
export function read(from: SmallNode): { words: string; said: string[] } {
  const said = new Set<string>(), LINES = new Set(['DIV', 'P', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'SECTION', 'HEADER', 'FOOTER', 'BUTTON', 'LABEL', 'TABLE', 'TD', 'TH'])
  const walk = (n: SmallNode): string => {
    if (n.nodeType === 3) return n.nodeValue ?? ''
    if (n.nodeType !== 1) return ''
    const el = n as SmallElement
    if (['style', 'script', 'svg'].includes(el.localName)) return ''
    for (const k of ['title', 'aria-label', 'aria-description', 'placeholder']) { const v = el.getAttribute(k); if (v) said.add(v) }
    const field = el.localName === 'input' ? ` [${el.value || el.getAttribute('value') || ''}] ` : ''
    return `${el.childNodes.map(walk).join('')}${field}${LINES.has(el.nodeName) ? '\n' : ['SPAN', 'B', 'EM', 'A'].includes(el.nodeName) ? ' ' : ''}`
  }
  return { words: walk(from).replace(/[ \t]+/g, ' ').replace(/(\n ?)+/g, '\n').trim(), said: [...said] }
}
