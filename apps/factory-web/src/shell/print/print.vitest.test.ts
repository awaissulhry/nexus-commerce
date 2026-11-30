import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { usePrintMode } from './print-mode'
import { printHref } from './print-model'

/**
 * owr-b-21 (the Owner, 2026-11-30: no Print, as the design): the office print view went. The shell draws no print frame and ignores
 * `?print=1`; the frame's ⋯ has no Print and no Keyboard line; the list frame draws no paper branch. Only the leftovers other lanes
 * still read stay, inert.
 */
describe('owr-b-21 — no print view', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('the shell has no print frame: `?print=1` is not read, no frame says print', () => {
    const shell = read('../office/OfficeShell.tsx')
    const view = read('../office/view/OfficeShellView.tsx')
    expect(shell).not.toContain('isPrintView')
    expect(shell).not.toContain('PrintModeProvider')
    expect(view).toContain("export type OfficeFrame = 'office' | 'window'")
    expect(view).not.toContain('PrintFrameView')
    expect(view).not.toContain("frame === 'print'")
  })

  it('the record frame and the list frame have no paper branch', () => {
    const frame = read('../../areas/_shared/record-frame/RecordFrame.tsx')
    const list = read('../../list-frame/ListFrame.tsx')
    for (const source of [frame, list]) {
      expect(source).not.toContain('usePrintMode')
      expect(source).not.toContain('printing')
    }
    expect(frame).not.toContain('fw-rcf-print')
    expect(frame).not.toContain("id: 'keys'")
    expect(frame).not.toContain("id: 'print'")
  })

  it('the leftovers other lanes still read are inert: never a print view; the address helper keeps its shape', () => {
    expect(usePrintMode()).toBe(false)
    expect(printHref('/w/DEMO/sales/orders/x', 'tab=lines')).toBe('/w/DEMO/sales/orders/x?tab=lines&print=1')
  })
})
