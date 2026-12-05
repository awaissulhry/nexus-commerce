import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'

/**
 * owr-s1-f14b (FINISH CHAT 11; the lead's A 2026-12-05: ONE window; prototype dl.js:80 `e.open` → ui.js:245-250 mockModal; the Owner's 1A
 * "Zoom…") — the portal's viewer offers "Zoom…" on a line's design page (a file that IS a line's `mockup.fileId`), which opens the ONE big
 * page window (lib/mockup-view BigPageWindow, the office's too) on the customer's own page read; its words in the portal's voice, en + it.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const KEYS = ['zoomBefore', 'zoomNext', 'zoomOf', 'zoomSmaller', 'zoomBigger', 'zoomPct', 'zoomWhole', 'zoomDownload', 'zoomDownloadFailed']

describe('owr-s1-f14b: the portal\'s "Zoom…"', () => {
  it('only a line\'s design page zooms; Zoom… opens the ONE window on the customer\'s own page read (the viewer closed first by the body)', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain('viewerZoomOf: (fileId: string) => linePages.some((page) => page.fileId === fileId)')
    expect(page).toContain('line.mockup?.fileId ? [{ fileId: line.mockup.fileId, name: line.mockup.name }] : []')
    expect(page).toContain('{zoomAt ? <ZoomPage pages={linePages} fileId={zoomAt} sheets={sheets} download={downloadPage} onClose={() => setZoomAt(null)} /> : null}')
    // Its Download is the files' own route (the content wall), as the viewer's.
    expect(page.slice(page.indexOf('const downloadPage'))).toContain('downloadLink(api, fileId)')
    const zoom = read('./view/ZoomPage.tsx')
    expect(zoom).toContain('<BigPageWindow')
    expect(zoom).toContain('<MockSheet ')
    expect(zoom).not.toMatch(/api\.|fetch\(/)
  })

  it('its words, in en and it (the portal\'s own voice)', () => {
    for (const locale of ['en', 'it'] as const) for (const key of KEYS) expect(typeof (CATALOGUE[locale]['portal-orders'] as Record<string, unknown>)[`look.mock.${key}`], `${locale} ${key}`).toBe('string')
    expect((CATALOGUE.it['portal-orders'] as Record<string, unknown>)['look.mock.zoomDownload']).toBe('Scaricate')
  })
})
