import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WINDOW_WIDTHS } from './model'

/**
 * owr-b-19 (19.4) — two windows at the design's 520 (prototype `css/base.css:219` `.modal{width:min(var(--mw,560px),…)}`, the `--mw` of
 * 520) with owr-b-18's opt-in `width` (lib/i18n/ds-parts Modal → `fw-win-w520`, window-width.css from 720 px; a phone keeps the bottom
 * sheet): "Put … on hold" (lib/production/work-order-acts) and "Log complaint" (quality/complaints). Only the width: each keeps its DS size
 * (the phone's sheet and every other window of the file draw as before). The DS Modal draws only in a browser: the sources are read.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The window's opening tag: from `<Modal` to its `footer=` (the props before the body). */
const modalProps = (text: string, from: string): string => {
  const at = text.indexOf('<Modal', text.indexOf(from))
  return text.slice(at, text.indexOf('footer=', at))
}

describe('owr-b-19 19.4 — two windows at the design\'s 520', () => {
  it('520 is one of the design widths (owr-b-18)', () => {
    expect(WINDOW_WIDTHS).toContain(520)
  })

  it('Put … on hold: width 520 beside its DS size md; Release the hold keeps its own size (no width)', () => {
    const text = source('../production/work-order-acts/view/HoldDialog.tsx')
    const hold = modalProps(text, 'export function HoldDialog(')
    expect(hold).toContain("t('hold.title', { number: numbers[0]! })")
    expect(hold).toContain('size="md"')
    expect(hold).toMatch(/\n\s+width=\{520\b/)
    expect(modalProps(text, 'export function LiftHoldDialog(')).not.toContain('width=')
    expect(text.match(/\n\s+width=\{/g)).toHaveLength(1)
  })

  it('Log complaint: width 520 beside its DS size lg, once', () => {
    const text = source('../../areas/quality/complaints/view/LogComplaintModal.tsx')
    const log = modalProps(text, 'export function LogComplaintModal(')
    expect(log).toContain("title={t('log.title')}")
    expect(log).toContain('size="lg"')
    expect(log).toMatch(/\n\s+width=\{520\b/)
    expect(text.match(/\n\s+width=\{/g)).toHaveLength(1)
  })
})
