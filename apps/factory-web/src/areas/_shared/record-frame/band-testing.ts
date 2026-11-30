import { textOf } from '../../../lib/record-thread/parts/testing'
import type { ChatPanel } from '../../../lib/record-frame/chat-panel'
import type { BandSlot } from '../../../shell/office/band-slot'

/**
 * owr-b-6a (BASE; plan § 3 D12; moved here in 6a.7 from the deleted areas/_shared/band-flags) — the record-band tests' reading kit (the
 * harness of owr-b-5a's band test, areas/finance/invoices/record/band.vitest.test.ts): the design band's html, its parts, its ONE main,
 * its ⋯ lines (with the DS Menu's stand-in, `data-line`), the chips' flag classes (band-chip.ts), the shell's band slot and a chat-panel
 * stand-in. Test-only: no page imports it.
 */

/** The design band's html (from the band to the frame's body). */
export const bandOf = (html: string): string => {
  const from = html.indexOf('class="fw-rcf-dband')
  return from < 0 ? '' : html.slice(from, html.search(/class="fw-rcf[ "]/))
}
/** The ⋯ lines' ids, in order (the Menu stand-in draws `data-line` per line; separators left out). */
export const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
/** The band's ONE main button: its words (from the main's place to the ⋯; '' when there is none). */
export const mainOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  if (at < 0) return ''
  const from = band.indexOf('>', at) + 1
  const menu = band.indexOf('class="menu-stand-in"')
  return textOf(band.slice(from, menu < 0 ? band.length : band.lastIndexOf('<', menu))).trim()
}
/** The chips' html: the ONE status, the chips and the save words (between the title's words and the acts). */
export const chipsOf = (band: string): string => {
  const from = band.indexOf('class="fw-rcf-dchips"')
  return from < 0 ? '' : band.slice(from, band.indexOf('class="fw-rcf-dacts"'))
}
/** The class lists of the DS pills and tags among the chips, in order. */
export const chipClassesOf = (chips: string): string[] => [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)
/** The DS pills and tags among the chips NOT drawn as the design's flag (the shared chipClassOf, band-chip.ts: `fw-band-chip is-<tone>`). */
export const unflaggedOf = (chips: string): string[] => chipClassesOf(chips).filter((name) => !/\bfw-band-chip is-(?:emerald|red|blue|yellow|slate)\b/.test(name))
/** True when every part is in the text, in this order. */
export const inOrder = (text: string, parts: readonly string[]): boolean => {
  const at = parts.map((part) => text.indexOf(part))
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
    oldHeader: html.includes('nds-detailhdr'),
    pills: (chipsOf(band).match(/class="nds-pill /g) ?? []).length,
    mains: (band.match(/class="fw-rcf-primary"/g) ?? []).length,
    menus: (band.slice(Math.max(0, band.indexOf('class="fw-rcf-dacts"'))).match(/class="menu-stand-in"/g) ?? []).length,
    menuAfterMain: mainAt < 0 || menuAt < 0 || menuAt > mainAt,
    live: band.includes('fw-rcf-live'),
  }
}
/**
 * The office shell's band slot as it gives it now. owr-b-21 (the Owner, 2026-11-30: no Print, as the design): the slot holds no Print any
 * more (the frame's ⋯ has no Print and no Keyboard line); the name stays so the band tests keep their one import.
 */
export const PRINT: BandSlot = { element: null, claim: () => () => undefined }
/** The office's chat panel, as S1's panel provides it (chat-target.vitest.test.ts): with it a named record's Chat leaves the band. */
export const PANEL: ChatPanel = { open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x' }
