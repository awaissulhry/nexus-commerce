import { createElement, Fragment, type ReactNode } from 'react'
import './keep-codes.css'

/**
 * PR-5 E3 (next round 2026-12-18, R4 item 3) — a record's code never breaks at its hyphens. A band title wraps on a phone (pp-fx7), and
 * the browser may break a line after any "-": "Avviso di spedizione ASN-2026-" / "0014" at 360–390 px. This is the ONE helper both doors
 * use where a band title is drawn (portal/shell PortalShellView, areas/_shared/record-frame RecordFrame), instead of one more local patch.
 *
 * A code is a word of upper-case letters (A–Z) and digits joined by "-", with at least one letter: ASN-2026-0014, SEED-PO-0001, SH-0042,
 * WH-MI. A word with a lower-case letter ("e-mail", "T-shirt"), any other letter (Urdu, accented Italian) or "_" is never a code. A code
 * longer than KEPT_MAX stays as it is: kept whole, it could be wider than a phone's line.
 *
 * The text is never changed: no U+2011 (a copied number would carry it and a search would miss it). The runs join back to the text
 * letter for letter, so copy and paste and screen readers read what was given.
 */

/** The longest code kept whole: 24 bold letters fit a 360 px phone's title line. */
export const KEPT_MAX = 24

export interface CodeRun {
  readonly text: string
  /** True: a code, drawn whole (`.fw-code`). */
  readonly code: boolean
}

/** A word in the sense of this helper: letters, digits, marks, "_" and "-", nothing between them. */
const WORD = /([\p{L}\p{N}\p{M}_-]+)/u
const CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/

function isCode(word: string): boolean {
  return word.length <= KEPT_MAX && CODE.test(word) && /[A-Z]/.test(word)
}

/** The text in runs: each code a run of its own, everything between the codes one run. Joined, the runs are the text. */
export function codeRuns(text: string): readonly CodeRun[] {
  const out: CodeRun[] = []
  let plain = ''
  for (const part of text.split(WORD)) {
    if (part === '') continue
    if (isCode(part)) {
      if (plain) out.push({ text: plain, code: false })
      plain = ''
      out.push({ text: part, code: true })
    } else plain += part
  }
  if (plain) out.push({ text: plain, code: false })
  return out
}

/**
 * The text with each code in a `<span class="fw-code">` (on one line; the line breaks before or after it). No code: the text itself, as a
 * string. `hover`: for the DS DetailHeader, which gives its title a hover text only when the title is a string — the runs then stand in a
 * span with the whole text as its hover text, so a title cut with "…" still shows in full on hover.
 */
export function keepCodes(text: string, options: { readonly hover?: boolean } = {}): ReactNode {
  const runs = codeRuns(text)
  if (!runs.some((run) => run.code)) return text
  const parts = runs.map((run) => (run.code ? createElement('span', { className: 'fw-code' }, run.text) : run.text))
  return options.hover ? createElement('span', { title: text }, ...parts) : createElement(Fragment, null, ...parts)
}

/**
 * FR-3 (fix round 2026-12-21, R1 #4) — an e-mail address never breaks at its hyphens either. The portal's legal foot drew
 * "PEC: seed-company-a@pec.example.com" as plain text, and the browser broke it after a "-" ("seed-" / "company-a@…"). A code is upper case
 * only (above), so an address needs its own rule: a word (no space inside) with one "@" and something on each side of it. An address
 * longer than ADDRESS_MAX stays as it is: kept whole, it could be wider than a phone's line (the page would scroll sideways).
 */

/** The longest address kept whole: about 40 letters fit a 360 px phone's foot line. */
export const ADDRESS_MAX = 40

const ADDRESS = /^[^\s@]+@[^\s@]+$/

function isAddress(word: string): boolean {
  return word.length <= ADDRESS_MAX && ADDRESS.test(word)
}

/** The text in runs: each address a run of its own (`code: true`, drawn whole), everything between them one run. Joined: the text. */
export function addressRuns(text: string): readonly CodeRun[] {
  const out: CodeRun[] = []
  let plain = ''
  for (const part of text.split(/(\s+)/)) {
    if (part === '') continue
    if (isAddress(part)) {
      if (plain) out.push({ text: plain, code: false })
      plain = ''
      out.push({ text: part, code: true })
    } else plain += part
  }
  if (plain) out.push({ text: plain, code: false })
  return out
}

/** The text with each address in a `<span class="fw-code">` (one line; the line breaks before or after it). No address: the text itself. */
export function keepAddresses(text: string): ReactNode {
  const runs = addressRuns(text)
  if (!runs.some((run) => run.code)) return text
  return createElement(Fragment, null, ...runs.map((run) => (run.code ? createElement('span', { className: 'fw-code' }, run.text) : run.text)))
}

/**
 * L1 (the look of the next round 2026-12-18, row 3) — the same rule for the DS RefPair, which takes its two values as plain strings
 * (packages/ui untouched) and lets a value break anywhere: "SEED- / SHIP- / 4410" in the portal ship notice's band at 720 px. The class
 * names for the pair's `className`: `fw-code-theirs` / `fw-code-ours` for each value that IS a code (keep-codes.css keeps that value on one
 * line, so the pair wraps between its two references, never inside a code). A value with words in it (or longer than KEPT_MAX) stays as
 * the DS draws it. Undefined: no value is a code.
 */
export function keepCodeRefs(refs: { readonly theirs?: string | null; readonly ours?: string | null }): string | undefined {
  const kept = (['theirs', 'ours'] as const).filter((side) => isCode((refs[side] ?? '').trim()))
  return kept.length > 0 ? kept.map((side) => `fw-code-${side}`).join(' ') : undefined
}
