import { MONEY_CLASS, maskText } from './mask'

/**
 * N18 — the screen mask: while the person hides amounts, every amount on the page is drawn as `••••` (mask.ts), the ones on the
 * page now and every one that comes later — grids, tabs, tiles, windows and dialogs (drawn into <body>), hints, chat cards.
 *
 * React must keep working, so the mask only ever changes the `nodeValue` of a text node that is there (and the `title` and
 * `aria-label` attributes); it never replaces, wraps or moves a node. It keeps each original and puts it back on Show (when the
 * page has not changed that text since). It never touches what a person types or edits (MASK_SKIP), never masks its own dots,
 * and stops watching while it writes, so its own changes are not news.
 *
 * NOT masked, on purpose: CSV / Excel exports, PDFs and printed papers stay real — a file is a deliberate act by a person who holds
 * the right, and the eye is not a right (a masked file would be a broken file). A browser print of the screen follows the screen.
 */

/** What the mask never reads: typed values, code, and text a person edits. */
export const MASK_SKIP = 'input, textarea, select, script, style, noscript, [contenteditable]:not([contenteditable="false"])'

/** The attributes that may say an amount (a hint, a screen reader's name). */
export const MASKED_ATTRIBUTES: readonly string[] = ['title', 'aria-label']

interface Kept {
  readonly original: string
  readonly masked: string
}

/** The mask's memory: each changed text and attribute with its original. Plain: a test drives it with stand-in nodes. */
export interface MaskLedger {
  /** Masks a text node (again, when the page changed it), or forgets it when it holds no amount any more. */
  text(node: Text): void
  /** Masks these attributes of an element (by default `title` and `aria-label`). */
  attributes(element: Element, names?: readonly string[]): void
  /** Forgets the nodes no longer on the page. */
  sweep(): void
  /** Puts every original back where the mask's dots still stand, and forgets them all. */
  restore(): void
}

export function createMaskLedger(): MaskLedger {
  const texts = new Map<Text, Kept>()
  const attributes = new Map<Element, Map<string, Kept>>()
  return {
    text(node) {
      const value = node.nodeValue ?? ''
      if (texts.get(node)?.masked === value) return // its own dots
      const parent = node.parentElement
      const masked = parent && !parent.closest(MASK_SKIP) ? maskText(value, parent.closest(`.${MONEY_CLASS}`) !== null) : null
      if (masked === null) {
        texts.delete(node)
        return
      }
      texts.set(node, { original: value, masked })
      node.nodeValue = masked
    },
    attributes(element, names = MASKED_ATTRIBUTES) {
      for (const name of names) {
        const value = element.getAttribute(name)
        const own = attributes.get(element)
        if (value !== null && own?.get(name)?.masked === value) continue // its own dots
        const masked = value === null ? null : maskText(value)
        // Its own dots inside a longer hint, and no amount beside them: another part of the page wrote more around them (lib/whole-text) and
        // takes it back. The original is kept, or the amount would be lost for good on Show.
        const mine = own?.get(name)?.masked
        if (value !== null && masked === null && mine !== undefined && value.includes(mine)) continue
        if (value === null || masked === null) {
          own?.delete(name)
          continue
        }
        const kept = own ?? new Map<string, Kept>()
        if (!own) attributes.set(element, kept)
        kept.set(name, { original: value, masked })
        element.setAttribute(name, masked)
      }
    },
    sweep() {
      for (const node of texts.keys()) if (!node.isConnected) texts.delete(node)
      for (const element of attributes.keys()) if (!element.isConnected) attributes.delete(element)
    },
    restore() {
      for (const [node, kept] of texts) if (node.nodeValue === kept.masked) node.nodeValue = kept.original
      for (const [element, names] of attributes) for (const [name, kept] of names) if (element.getAttribute(name) === kept.masked) element.setAttribute(name, kept.original)
      texts.clear()
      attributes.clear()
    },
  }
}

/** Masks every amount under `root` now and as the page changes; the returned function stops and puts every original back. */
export function startScreenMask(root: HTMLElement): () => void {
  const ledger = createMaskLedger()
  const doc = root.ownerDocument
  // A skipped element's whole subtree is left out (a field, a script, an editor).
  const filter: NodeFilter = { acceptNode: (node) => (node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(MASK_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }
  const walk = (start: Node) => {
    if (start.nodeType === Node.TEXT_NODE) return ledger.text(start as Text)
    if (start.nodeType !== Node.ELEMENT_NODE) return
    ledger.attributes(start as Element)
    const walker = doc.createTreeWalker(start, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) ledger.text(node as Text)
      else ledger.attributes(node as Element)
    }
  }
  const observer = new MutationObserver((records) => {
    observer.disconnect() // the mask's own writes are not news (no loop)
    let removed = false
    for (const record of records) {
      if (record.type === 'characterData') ledger.text(record.target as Text)
      else if (record.type === 'attributes') ledger.attributes(record.target as Element, record.attributeName ? [record.attributeName] : MASKED_ATTRIBUTES)
      else {
        record.addedNodes.forEach(walk)
        removed ||= record.removedNodes.length > 0
      }
    }
    if (removed) ledger.sweep()
    watch()
  })
  const watch = () => observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...MASKED_ATTRIBUTES] })
  walk(root)
  watch()
  return () => {
    observer.disconnect()
    ledger.restore()
  }
}
