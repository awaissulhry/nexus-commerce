import { textOf } from '../../../lib/record-thread/parts/testing'
import type { ChatPanel } from '../../../lib/record-frame/chat-panel'
import type { BandSlot } from '../../../shell/office/band-slot'

/**
 * owr-b-19 (19.2; plan § 3 D12) — the ONE reading kit of the record-band tests (it began as owr-b-6a's, moved here in 6a.7; owr-b-6b's
 * quality/_shared/band-testing.ts and the helpers each band test carried itself are folded in). Pure string reads of a page drawn on the
 * server: the design band, its ⋯ lines (the DS Menu stand-in each test mocks draws `data-line`, and `data-held` on a held line), its ONE
 * main, its chips and their flag classes (band-chip.ts), the shell's band slot and a chat-panel stand-in. The kit reads from
 * `class="fw-rcf-dband"` on: the office shell around a design case draws its own page head before the frame in a static render, and
 * that head is not the record's band. Test-only: no page imports it. The mocks (RecordFrame spy, DS Menu, band slot) stay in each test
 * file (vi.mock runs before the imports).
 */

/** The page from the record's design band on (the office shell's own page head, drawn before it, left out); '' with no design band. */
export const fromBand = (html: string): string => {
  const at = html.indexOf('class="fw-rcf-dband')
  return at < 0 ? '' : html.slice(at)
}
/** The design band's html (from the band to the frame's body); '' with no design band. */
export const bandOf = (html: string): string => {
  const at = html.indexOf('class="fw-rcf-dband')
  if (at < 0) return ''
  const end = html.slice(at).search(/class="fw-rcf[ "]/)
  return html.slice(at, end < 0 ? undefined : at + end)
}
/**
 * owr-b-24: the page cut where its OWN body starts (the first element of `bodyClass`, e.g. the project's `fw-prjr`). A frame with
 * `ownBody` draws no `fw-rcf` body column after its band, so `bandOf` would read on into the page's body (its pills, its menus): read such
 * a band as `bandOf(beforeOwnBody(html, 'fw-prjr'))`, `brokenRulesOf(beforeOwnBody(html, 'fw-prjr'))`. No such element: the page whole.
 */
export const beforeOwnBody = (html: string, bodyClass: string): string => {
  const at = html.indexOf(`class="${bodyClass}`)
  return at < 0 ? html : html.slice(0, at)
}
/** The ⋯ lines' ids, in order (the Menu stand-in draws `data-line` per line; separators left out). */
export const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
/** The held ⋯ lines' ids, in order (the Menu stand-in marks a disabled line `data-held="true"`). */
export const heldLinesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)" data-held="true"/g)].map((match) => match[1]!)
/** The band's ONE main button: its words (from the main's place to the ⋯; '' when there is none). */
export const mainOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  if (at < 0) return ''
  const from = band.indexOf('>', at) + 1
  const menu = band.indexOf('class="menu-stand-in"')
  return textOf(band.slice(from, menu < 0 ? band.length : band.lastIndexOf('<', menu))).trim()
}
/** The chips' html: the ONE status, the chips and the save words (between the title's words and the acts); '' with no chips. */
export const chipsOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-dchips"')
  if (at < 0) return ''
  const end = band.indexOf('class="fw-rcf-dacts"', at)
  return band.slice(at, end < 0 ? undefined : end)
}
/** The class lists of the DS pills and tags in a part of the band, in order. */
export const chipClassesOf = (chips: string): string[] => [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)
/** The DS pills and tags among the chips NOT drawn as the design's flag (the shared chipClassOf, band-chip.ts: `fw-band-chip is-<tone>`). */
export const unflaggedOf = (chips: string): string[] => chipClassesOf(chips).filter((name) => !/\bfw-band-chip is-(?:emerald|red|blue|yellow|slate|violet)\b/.test(name))
/**
 * True when every part is there and each one's FIRST place comes after the one before (a text: its words; a list: its items, whole).
 * A part found earlier as well counts at its first place.
 */
export const inOrder = (all: string | readonly string[], parts: readonly string[]): boolean => {
  const at = parts.map((part) => (typeof all === 'string' ? all.indexOf(part) : all.indexOf(part)))
  return at.every((index) => index >= 0) && at.every((index, n) => n === 0 || index > at[n - 1]!)
}
/** The design band's rule, read off the html: the band, never the old DetailHeader; ONE pill; at most ONE main; the ⋯ (when the band has one:
 * none without the page's own lines — owr-b-21: no Print, no Keyboard line) after the main; no Live part. */
export const bandRule = (html: string): { design: boolean; oldHeader: boolean; pills: number; mains: number; menus: number; menuAfterMain: boolean; live: boolean } => {
  const band = bandOf(html)
  const mainAt = band.indexOf('class="fw-rcf-primary"')
  const menuAt = band.indexOf('aria-haspopup="menu"', Math.max(0, band.indexOf('class="fw-rcf-dacts"')))
  return {
    design: band.includes('class="fw-rcf-dband'),
    oldHeader: fromBand(html).includes('nds-detailhdr'),
    pills: (chipsOf(band).match(/class="nds-pill /g) ?? []).length,
    mains: (band.match(/class="fw-rcf-primary"/g) ?? []).length,
    menus: (band.slice(Math.max(0, band.indexOf('class="fw-rcf-dacts"'))).match(/class="menu-stand-in"/g) ?? []).length,
    menuAfterMain: mainAt < 0 || menuAt < 0 || menuAt > mainAt,
    live: band.includes('fw-rcf-live'),
  }
}
/**
 * The whole band rule in words (owr-b-6b's; brief owr-b-6 § 1, owr-b-12 / owr-b-14): the design band, no old DetailHeader from the band
 * on, ONE pill, at most ONE ⋯ and after the main, ONE main — owr-b-21 (the Owner, 2026-11-30; pin moved): the ⋯ holds only the page's own
 * lines (no shell Print, no Keyboard line), so a band without lines of its own has none —, no Live / freshness word, every Pill / Tag the
 * design's outlined flag, no button inside the chips, no Chat door with the office chat panel. Returns the broken rules in words (empty:
 * all kept).
 */
export function brokenRulesOf(html: string, options: { readonly panel?: boolean } = {}): string[] {
  const broken: string[] = []
  const band = bandOf(html)
  if (!band.includes('class="fw-rcf-dband')) broken.push('no design band')
  if (fromBand(html).includes('nds-detailhdr')) broken.push('an old DetailHeader in the record frame')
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
  const plain = unflaggedOf(chipsOf(band))
  if (plain.length > 0) broken.push(`chips not drawn as flags: ${plain.join(' | ')}`)
  if (/<button\b/.test(chipsOf(band))) broken.push('a button inside the chips')
  if (options.panel && band.includes('aria-keyshortcuts="Meta+J Control+J"')) broken.push('a Chat door in the band with the panel')
  return broken
}
/**
 * The office shell's band slot as it gives it now. owr-b-21 (the Owner, 2026-11-30: no Print, as the design): the slot holds no Print any
 * more (the frame's ⋯ has no Print and no Keyboard line); the name stays so the band tests keep their one import.
 */
export const PRINT: BandSlot = { element: null, claim: () => () => undefined }
/** The office's chat panel, as S1's panel provides it (chat-target.vitest.test.ts): with it a named record's Chat leaves the band. */
export const PANEL: ChatPanel = { open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x' }
