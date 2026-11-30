import { textOf } from '../../../lib/record-thread/parts/testing'
import type { ChatPanel } from '../../../lib/record-frame/chat-panel'

/**
 * owr-b-6b — the test kit of the record bands of Quality and Compliance (D12; brief owr-b-6 § 6, the 5a harness of
 * finance/invoices/record/band.vitest.test.ts). Pure string reads of a page drawn on the server: the design band, its ⋯ lines (the DS Menu
 * stand-in draws `data-line`), its ONE main, its chips. The band-slot, RecordFrame and Menu mocks live in each test file (vi.mock).
 */

/** The record frame's part of a page (its band and body), after any office shell head drawn before it. */
export function frameOf(html: string): string {
  const at = html.indexOf('class="fw-rcf-band"')
  return at < 0 ? '' : html.slice(at)
}

/** The design band (from `fw-rcf-dband` to the frame's body). */
export function bandOf(html: string): string {
  const at = html.indexOf('class="fw-rcf-dband')
  if (at < 0) return ''
  const end = html.slice(at).search(/class="fw-rcf[ "]/)
  return html.slice(at, end < 0 ? undefined : at + end)
}

/** The ⋯ lines' ids, in order. */
export const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)

/** The band's ONE main button: its words ('' where the band has none). */
export function mainOf(band: string): string {
  const at = band.indexOf('class="fw-rcf-primary"')
  if (at < 0) return ''
  const from = band.indexOf('>', at) + 1
  const menu = band.indexOf('class="menu-stand-in"')
  return textOf(band.slice(from, menu < 0 ? undefined : band.lastIndexOf('<', menu))).trim()
}

/** The band's chips row (the ONE status, the chips, the save words). */
export function chipsOf(band: string): string {
  const at = band.indexOf('class="fw-rcf-dchips"')
  if (at < 0) return ''
  const end = band.indexOf('class="fw-rcf-dacts"', at)
  return band.slice(at, end < 0 ? undefined : end)
}

/** The class of every DS Pill and Tag in a part of the band. */
export const chipClassesOf = (part: string): string[] => [...part.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)

/** True when every part of `words` is in `text`, in that order. */
export function inOrder(text: string, words: readonly string[]): boolean {
  let from = 0
  for (const word of words) {
    const at = text.indexOf(word, from)
    if (at < 0) return false
    from = at + word.length
  }
  return true
}

/** The office's chat panel as a context value (no panel shows a record yet). */
export const PANEL: ChatPanel = { open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-test' }

/**
 * The rules every design band here keeps (brief § 1, owr-b-12 / owr-b-14): the design band, ONE pill, at most ONE ⋯ and after the main —
 * owr-b-21 (the Owner, 2026-11-30; pin moved): the ⋯ holds only the page's own lines (no shell Print, no Keyboard line), so a band
 * without lines of its own has none —, no Live / freshness word, every Pill / Tag drawn as the design's outlined flag, no button inside a
 * chip, no Chat door with the office chat panel. Returns the broken rules in words (empty: all kept).
 */
export function bandRule(html: string, options: { readonly panel?: boolean } = {}): string[] {
  const broken: string[] = []
  const band = bandOf(html)
  if (!band.includes('class="fw-rcf-dband')) broken.push('no design band')
  if (frameOf(html).includes('nds-detailhdr')) broken.push('an old DetailHeader in the record frame')
  if ((band.match(/class="nds-pill /g) ?? []).length !== 1) broken.push(`pills: ${(band.match(/class="nds-pill /g) ?? []).length}`)
  const menus = (band.match(/aria-haspopup="menu"/g) ?? []).length
  if (menus > 1) broken.push('more than ONE ⋯')
  const main = band.indexOf('class="fw-rcf-primary"')
  if (main >= 0 && menus > 0 && band.indexOf('aria-haspopup="menu"') < main) broken.push('the ⋯ before the main')
  const menuAt = band.indexOf('class="menu-stand-in"')
  const mainPart = main < 0 ? '' : band.slice(main, menuAt < 0 ? undefined : menuAt)
  if ((mainPart.match(/<(button|a)\b/g) ?? []).length > 1) broken.push('more than ONE main')
  const lines = linesOf(band)
  if (menus > 0 && lines.length === 0) broken.push('a ⋯ without lines')
  if (lines.includes('keys')) broken.push('a Keyboard line in the ⋯ (owr-b-21: none)')
  const text = textOf(band)
  if (/\bLive\b|\bUpdated \d|fw-q-asof|fw-rcf-live/.test(text + band)) broken.push('a Live / freshness word')
  const chips = chipsOf(band)
  const plain = chipClassesOf(chips).filter((name) => !/\bfw-band-chip is-(emerald|red|blue|yellow|slate)\b/.test(name))
  if (plain.length > 0) broken.push(`chips not drawn as flags: ${plain.join(' | ')}`)
  if (/<button\b/.test(chips)) broken.push('a button inside the chips')
  if (options.panel && band.includes('aria-keyshortcuts="Meta+J Control+J"')) broken.push('a Chat door in the band with the panel')
  return broken
}
