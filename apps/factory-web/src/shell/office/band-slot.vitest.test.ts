import { createElement, type ReactNode } from 'react'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { permissionCheck } from '../../lib/session/session'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { DEMO_COMPANIES, DEMO_TAG, DEMO_USER, rolePermissions } from '../design-data'
import { officeNavFor } from '../nav/office-nav'
import { useBandSlot } from './band-slot'
import { OfficeShellView, type OfficeShellViewModel } from './view/OfficeShellView'

/** B-TH-213 — the record band slot: a record page draws its band in the shell's area band row (no packages/ui change). */

// owr-b-27 (pin moved; was `slot.actions ?? 'no shell actions'`): the slot has no `actions` part at all — the reader says so when the key is
// absent from what the shell hands out, in every place below.
function Reader(): ReactNode {
  const slot = useBandSlot()
  return createElement('p', { 'data-slot': slot.element ? 'element' : 'none', 'data-claim': typeof slot.claim }, 'actions' in slot ? 'shell actions' : 'no shell actions', slot.status ?? null)
}

const shell = (path: string, frame: OfficeShellViewModel['frame'] = 'office'): OfficeShellViewModel => ({
  nav: officeNavFor(permissionCheck(rolePermissions('owner'))),
  path,
  frame,
  switcher: { companies: DEMO_COMPANIES, company: 'DEMO', sites: [], site: null, path },
  user: DEMO_USER,
  tenantTag: DEMO_TAG,
  banners: [],
  live: 'live',
})

describe('the band slot', () => {
  it('a record page in an area with pages reads the slot: owr-b-21 — no Print from the shell (the design draws none); no live state while live', () => {
    const html = render(createElement(OfficeShellView, { model: shell('/sales/orders/0190f0e2-3333-7000-8000-000000000002') }, createElement(Reader)))
    expect(html).toContain('data-claim="function"')
    // No claim yet on the server: the crumbs stay and no element is handed out (the page draws its band itself until it claims).
    expect(html).toContain('data-slot="none"')
    const page = /<main[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? ''
    // owr-b-21 (pin moved; the Owner, 2026-11-30): the shell gives no Print button or line any more.
    expect(textOf(page)).toContain('no shell actions')
    expect(textOf(page)).not.toContain('Print')
    // owr-b-3 W12 (pin moved): nothing while live updates work (was: the Live chip) …
    expect(page).not.toContain('fw-live')
    // … and ONE short notice only while they are lost.
    const lost = render(createElement(OfficeShellView, { model: { ...shell('/sales/orders/0190f0e2-3333-7000-8000-000000000002'), live: 'offline' } }, createElement(Reader)))
    const lostPage = /<main[^>]*>([\s\S]*)<\/main>/.exec(lost)?.[1] ?? ''
    expect(lostPage).toContain('fw-live fw-live-offline')
    expect(textOf(lostPage)).toContain('Updates paused — reconnecting…')
  })

  it('owr-b-3 W12: a LIST page gets no Print from the slot — a list head has no Print, as the design draws it', () => {
    const html = render(createElement(OfficeShellView, { model: shell('/sales/orders') }, createElement(Reader)))
    const page = /<main[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? ''
    expect(textOf(page)).toContain('no shell actions')
  })

  it('a window has no band row: no slot, the record draws its own band (owr-b-21: there is no print view)', () => {
    const html = render(createElement(OfficeShellView, { model: shell('/sales/orders/0190f0e2-3333-7000-8000-000000000002', 'window') }, createElement(Reader)))
    expect(textOf(html)).toContain('no shell actions')
  })

  it('outside the office shell (a design case alone): no slot', () => {
    expect(textOf(render(createElement(Reader)))).toContain('no shell actions')
  })

  it('the shell’s change is the slot only: the claimed row is an empty element the record portals into', () => {
    const source = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
    expect(source).toContain('band.claimed ? <div ref={band.ref} className="fw-band-slot fw-page-part" />')
    expect(source).toContain('<BandSlotContext.Provider value={band.value}>{children}</BandSlotContext.Provider>')
  })

  it('owr-b-27: the slot has no `actions` part — the type names none and no page reads one', () => {
    // Code, not the comments that say the part went.
    const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
    expect(code(readFileSync(new URL('./band-slot.tsx', import.meta.url), 'utf8'))).not.toMatch(/\bactions\b/)
    // Every page that takes the slot (`const <name> = useBandSlot()`) reads no `<name>.actions`.
    const src = new URL('../../', import.meta.url).pathname
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((path) => /\.tsx?$/.test(path) && !/\.vitest\.test\.tsx?$/.test(path))
    let readers = 0
    for (const path of files) {
      const text = readFileSync(join(src, path), 'utf8')
      if (!text.includes('useBandSlot()')) continue
      const source = code(text)
      for (const found of source.matchAll(/const (\w+) = useBandSlot\(\)/g)) {
        readers += 1
        expect(source, path).not.toMatch(new RegExp(`\\b${found[1]}\\??\\.actions\\b`))
      }
    }
    expect(readers).toBeGreaterThan(5)
  })
})

/**
 * owr-b-21 (the Owner, 2026-11-30: no Print, as the design): the office print view went. The shell draws no print frame and ignores
 * `?print=1`; the frame's ⋯ has no Print and no Keyboard line; the list frame draws no paper branch. owr-b-27: moved here from
 * `shell/print/print.vitest` when that folder went (its last leftovers, `printHref` and `usePrintMode`, had no reader left).
 */
describe('owr-b-21 — no print view', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('the shell has no print frame: `?print=1` is not read, no frame says print', () => {
    const shell = read('./OfficeShell.tsx')
    const view = read('./view/OfficeShellView.tsx')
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

  it('owr-b-27 (pin moved; was "the leftovers other lanes still read are inert"): the leftovers went — no `shell/print/` folder', () => {
    expect(existsSync(new URL('../print', import.meta.url))).toBe(false)
  })
})
