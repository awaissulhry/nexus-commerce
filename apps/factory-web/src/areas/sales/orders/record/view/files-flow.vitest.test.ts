import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { windowBody, windowHeld } from '../../../../../lib/record-thread/files-view/asks/asks'
import { ORDER_FLOW_NS } from '../flow-words'

/**
 * owb-of6 step 4 — the Files tab, office face only (design plan § 5o, § 5p point 1; L5): a file's download button shows on hover (always
 * on touch); Download all calls the zip ONCE (of1's `POST /sales/orders/:id/files/zip`) and says the files it left out
 * (`x-left-out`); Ask again asks why and sends it. The portal's Files body stays as it is. Written, not run (Owner rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owb-of6 step 4: Download all calls the zip once', () => {
  it('one POST to the zip route, reading x-left-out; the head\'s ONE button (the ⋯ keeps file-by-file only without a zip door)', () => {
    const api = read('../band/api.ts')
    expect(api).toContain("api.bytes(`/sales/orders/${encodeURIComponent(orderId)}/files/zip`, {")
    expect(api).toContain("headers.get('x-left-out')")
    expect(api.match(/files\/zip/g)?.length).toBe(1)
    const flow = read('../band/use-order-flow.ts')
    expect(flow).toContain('if (!orderId || zip.busy) return') // one zip at a time
    const tab = read('./FilesTab.tsx')
    // owr-s2-27 (look round 3 M-59, the pin moved): the design's plain button on the real page, quiet on the older face; still ONE.
    expect(tab).toContain('<Button key="zip" size="sm" variant={plain}')
    expect(tab).toContain("const plain = flow ? 'secondary' : 'quiet'")
    expect(tab).toContain("if (choosable.length > 1 && !zipping) items.push({ id: 'download-all'")
    expect(tab).toContain("f('zip.leftOut', { count: zip.leftOut })")
  })
})

// s3-files (owner round 12-17, N11 "Files like Gmail"; pin moved on purpose): every tile shows its Download (both faces, never hidden
// until hover: the design's tile "preview · name · from · Download · ⋯"); the tick box is what waits for hover (always on touch).
describe('s3-files: the tile\'s Download is always there; the tick box shows on hover or focus (always on touch)', () => {
  it('the tile\'s Download is a named icon button; the tick box hides only on a pointer screen until hover, focus or chosen', () => {
    const view = read('../../../../../lib/record-thread/files-view/view/FilesView.tsx')
    expect(view).toContain("aria-label={t('card.downloadOf', { name: file.name })} title={t('card.download')} onClick={() => actions?.onOrderOpen?.(file.id, 'download')}")
    const css = read('../../../../../lib/record-thread/files-view/view/files-tiles.css')
    expect(css).toContain('@media (hover: none) {')
    expect(css).toContain('.fw-ft-tile:focus-within .fw-ft-check')
  })
})

describe('owb-of6 step 4: Ask again asks why and sends it', () => {
  // owr-s4-f9 (pin moved; OFFICE-ORDERS row 35, design files.js:46-49, :88): the why is REQUIRED — "Why? What must be different?", 3–500
  // letters (owb-of-f1c had made it optional; the server still takes an empty one: named).
  it('the why is required: empty is held; 3–500 letters go in the body', () => {
    const at = { version: 3 } as unknown as Parameters<typeof windowBody>[1]
    expect(windowHeld({ kind: 'again', askId: 'a-1', reason: '', dueOn: '2026-12-01' }, null)).toBe('win.why.held')
    expect(windowHeld({ kind: 'again', askId: 'a-1', reason: '  ', dueOn: '2026-12-01' }, null)).toBe('win.why.held')
    expect(windowHeld({ kind: 'again', askId: 'a-1', reason: 'no', dueOn: '2026-12-01' }, null)).toBe('win.why.held')
    expect(windowHeld({ kind: 'again', askId: 'a-1', reason: 'x'.repeat(501), dueOn: '2026-12-01' }, null)).toBe('win.why.held')
    expect(windowBody({ kind: 'again', askId: 'a-1', reason: ' Wrong size on page 2 ', dueOn: '2026-12-01' }, at)).toEqual({ version: 3, reason: 'Wrong size on page 2' })
    expect(CATALOGUE.en['file-asks']?.['again.why']).toBe('Why? What must be different?')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['file-asks']?.['again.why'], locale).not.toMatch(/optional|facoltativo/)
    for (const locale of LOCALES) expect(CATALOGUE[locale]['file-asks']?.['cancel.why'], locale).toBeTruthy()
  })
  it('every new word in English and Italian', () => {
    for (const locale of LOCALES) for (const key of ['zip.all', 'zip.busy', 'zip.failed', 'zip.leftOut_one', 'zip.leftOut_other']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
