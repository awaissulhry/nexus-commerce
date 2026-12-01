import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { I18nProvider } from '../../i18n/provider'
import { viewerTagOf, type ViewerFile } from './model'
import { FileViewer, type FileViewerProps } from './view/FileViewer'

// The DS Modal opens only in a browser (after hydration, in a portal): here it draws in place with the DS's own head / body / foot
// classes, so the window's parts are read where the DS puts them (the name block, the head actions before ×, the body, the foot).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, headerActions, children, footer, className }: { open: boolean; title?: ReactNode; subtitle?: ReactNode; headerActions?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string }) =>
    open
      ? createElement(
          'section',
          { role: 'dialog', className: `nds-modal ${className ?? ''}` },
          createElement('div', { className: 'nds-modal-h' }, createElement('div', { className: 'nds-modal-hl' }, createElement('div', { className: 't' }, title), createElement('div', { className: 'sub' }, subtitle)), headerActions != null ? createElement('div', { className: 'nds-modal-h-actions' }, headerActions) : null, createElement('button', { className: 'nds-modal-x' }, '×')),
          createElement('div', { className: 'nds-modal-b' }, children),
          footer != null ? createElement('div', { className: 'nds-modal-f' }, footer) : null,
        )
      : null
  return { ...actual, Modal }
})

/**
 * owr-s1-21 — S2's ask 2026-12-01 08:55 (look/S2.md M-61 r7: "760 × 796, no thumbnail in the head, a PDF toolbar row, an empty foot"):
 * the ONE large viewer as the design draws it (prototype js/dl.js:73-81 `fileViewer`, css v2.css:945-946, q-order.css:15-22) — HEAD the
 * file's picture (a photo, else its kind tag) · its name · "File n of m · …" · ‹ › always (held at either end) · ×; BODY the file on the
 * sunken ground, a PDF in a frame 68 % of the screen high without the DS bar's name and Download; FOOT "Show in the chat" left, the ONE
 * filled Download right; no foot when nothing is in it. Width 760 through the frame's `width` (owr-s1-14, pinned in asks.vitest).
 */

const file = (over: Partial<ViewerFile>): ViewerFile => ({
  id: 'f',
  name: 'Spec.pdf',
  contentType: 'application/pdf',
  kind: 'DOCUMENT',
  sizeBytes: 3_000,
  status: 'AVAILABLE',
  quarantineReason: null,
  src: 'blob:spec',
  downloadHref: '#spec',
  mayOpen: true,
  ...over,
})
const THREE = [file({ id: 'a', name: 'Spec.pdf' }), file({ id: 'b', name: 'Sizes.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', src: null }), file({ id: 'c', name: 'Collar.jpg', contentType: 'image/jpeg', kind: 'PHOTO', src: 'blob:collar' })]

const draw = (props: Partial<FileViewerProps> & Pick<FileViewerProps, 'files' | 'index'>, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(FileViewer, { walk: 'all', onIndex: () => undefined, onClose: () => undefined, onDownload: () => undefined, ...props })))
const part = (html: string, from: string, to?: string) => {
  const at = html.indexOf(from)
  if (at < 0) return ''
  const end = to ? html.indexOf(to, at) : -1
  return end < 0 ? html.slice(at) : html.slice(at, end)
}
const head = (html: string) => part(html, 'class="nds-modal-h"', 'class="nds-modal-b"')
const foot = (html: string) => part(html, 'class="nds-modal-f"')

describe('owr-s1-21 — the viewer window\'s HEAD', () => {
  it('the file\'s picture left of its name: a PDF its red tag "PDF" (aria-hidden), the name and "File 1 of 3 · …" under it', () => {
    const html = head(draw({ files: THREE, index: 0 }))
    expect(html).toMatch(/<div class="t"><span class="fw-rtp-vthumb" aria-hidden="true"><span class="fw-rtp-vtag is-danger">PDF<\/span><\/span>Spec\.pdf<\/div>/)
    expect(html).toContain('File 1 of 3')
    expect(html.indexOf('fw-rtp-vthumb')).toBeLessThan(html.indexOf('nds-modal-h-actions'))
  })
  it('a photo of the walk: the photo itself; a sheet its green tag; a kind with no colour its letters on grey', () => {
    expect(head(draw({ files: THREE, index: 2 }))).toContain('<span class="fw-rtp-vthumb" aria-hidden="true"><img src="blob:collar" alt=""/></span>')
    expect(head(draw({ files: THREE, index: 1 }))).toContain('<span class="fw-rtp-vtag is-success">XLSX</span>')
    expect(head(draw({ files: [file({ name: 'notes.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', src: null })], index: 0 }))).toContain('<span class="fw-rtp-vtag is-neutral">DOCX</span>')
  })
  it('‹ › in the head, before ×, ALWAYS drawn — held at either end (one file: both held), named with the file they open', () => {
    const first = head(draw({ files: THREE, index: 0 }))
    expect(first.match(/fw-rtp-step/g)).toHaveLength(2)
    expect(first.indexOf('nds-modal-h-actions')).toBeLessThan(first.indexOf('nds-modal-x'))
    expect(first).toMatch(/aria-label="The file before"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*aria-label="The file before"/)
    expect(first).toContain('aria-label="The next file: Sizes.xlsx"')
    const middle = head(draw({ files: THREE, index: 1 }))
    expect(middle).toContain('aria-label="The file before: Spec.pdf"')
    expect(middle).toContain('aria-label="The next file: Collar.jpg"')
    expect(middle).not.toContain('aria-disabled="true"')
    const one = head(draw({ files: [file({})], index: 0 }))
    expect(one.match(/fw-rtp-step/g)).toHaveLength(2)
    expect(one.match(/aria-disabled="true"/g)).toHaveLength(2)
    // never in the foot any more (owr-s1-14's walk sat in the foot, and only with more than one file)
    expect(foot(draw({ files: THREE, index: 1 }))).not.toContain('fw-rtp-step')
  })
})

describe('owr-s1-21 — the viewer window\'s FOOT', () => {
  it('"Show in the chat" left, then the grow, then Download — the ONE filled button — for a PDF too', () => {
    const html = foot(draw({ files: [file({ messageId: 'm1' })], index: 0, onGoToMessage: () => undefined }))
    expect(html.indexOf('Show in the chat')).toBeGreaterThan(-1)
    expect(html.indexOf('Show in the chat')).toBeLessThan(html.indexOf('grow fw-rtp-grow'))
    expect(html.indexOf('grow fw-rtp-grow')).toBeLessThan(html.indexOf('Download'))
    expect(html).toMatch(/class="nds-btn primary"[^>]*>[\s\S]*?Download<\/button>/)
    expect(html.match(/nds-btn primary/g)).toHaveLength(1)
  })
  it('a link Download (no host download) is the filled one too; a held file with nothing to show in the chat has NO foot', () => {
    expect(foot(draw({ files: [file({ src: null })], index: 0, onDownload: undefined }))).toMatch(/class="nds-btn primary"[^>]*href="#spec"|href="#spec"[^>]*class="nds-btn primary"/)
    const held = draw({ files: [file({ status: 'QUARANTINED', quarantineReason: 'scan_pending' })], index: 0 })
    expect(held).not.toContain('class="nds-modal-f"')
    expect(held).not.toContain('Download')
  })
  it('the words, en and it (the portal reads voi: outside-words)', () => {
    const say = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, ['record-thread-popups'])['record-thread-popups'] ?? {})
    expect([say('en')('viewer.previous'), say('en')('viewer.next'), say('en')('viewer.goToMessage')]).toEqual(['The file before', 'The next file', 'Show in the chat'])
    expect([say('it')('viewer.previous'), say('it')('viewer.next'), say('it')('viewer.goToMessage')]).toEqual(['Il file precedente', 'Il file successivo', 'Mostra nella chat'])
    const outside = JSON.parse(readFileSync(new URL('../../../../messages/it/outside-words.json', import.meta.url), 'utf8')) as Record<string, Record<string, Record<string, string>>>
    expect(outside['record-thread-popups']?.viewer?.goToMessage).toBe('Mostrate nella chat')
    for (const locale of LOCALES) expect(say(locale)('viewer.goToMessage')).not.toBe('viewer.goToMessage')
  })
})

describe('owr-s1-21 — the kind tag and the window\'s CSS', () => {
  it('viewerTagOf: the chat\'s ONE tag (PDF red, a sheet green, a picture blue), else the extension (at most 4 letters) on grey', () => {
    expect(viewerTagOf({ name: 'a.pdf', contentType: 'application/pdf' })).toEqual({ letters: 'PDF', tone: 'danger' })
    expect(viewerTagOf({ name: 'a.csv', contentType: 'text/csv' })).toEqual({ letters: 'CSV', tone: 'success' })
    expect(viewerTagOf({ name: 'a.jpeg', contentType: 'image/jpeg' })).toEqual({ letters: 'JPG', tone: 'info' })
    expect(viewerTagOf({ name: 'voice.webm', contentType: 'audio/webm' })).toEqual({ letters: 'WEBM', tone: 'neutral' })
    expect(viewerTagOf({ name: 'IT0001_00003.xml', contentType: 'application/xml' })).toEqual({ letters: 'XML', tone: 'neutral' })
    expect(viewerTagOf({ name: 'scan', contentType: 'application/octet-stream' })).toEqual({ letters: 'FILE', tone: 'neutral' })
  })
  it('the design\'s sizes and grounds, DS tokens only (popups.css)', () => {
    const css = readFileSync(new URL('./popups.css', import.meta.url), 'utf8')
    // head: the picture 58 × 42 (q-order.css:15), the tag 30 × 36 / 9 px (q-order.css:17), ‹ › at the ×'s 34 px from 720 px, 12 px apart
    expect(css).toContain('.nds-modal-hl:has(> .t > .fw-rtp-vthumb) {')
    expect(css).toMatch(/\.fw-rtp-vthumb \{[^}]*inline-size: 58px;[^}]*block-size: 42px;/)
    expect(css).toMatch(/\.fw-rtp-vtag \{[^}]*inline-size: 30px; block-size: 36px; border-radius: 6px; font-size: 9px;/)
    expect(css).toContain('.fw-rtp-vtag.is-danger { background: var(--nds-signal-red); }')
    expect(css).toContain('.fw-rtp-step.nds-btn { inline-size: 34px; block-size: 34px; border-radius: 9px; }')
    expect(css).toContain('.nds-modal.fw-rtp-viewer-win .nds-modal-h-actions { gap: 12px; }')
    // body: the sunken ground (v2.css:945), the PDF frame 68vh in all, no line, corner 4 (v2.css:946)
    expect(css).toContain('.nds-modal.fw-rtp-viewer-win > .nds-modal-b { background: var(--nds-surface-sunken); }')
    expect(css).toContain('.fw-rtp-viewer .nds-pdf { block-size: 68vh; border: 0; border-radius: 4px; }')
    expect(css).toContain('.fw-rtp-viewer .nds-pdf > .nds-pdf-stage { flex: 1 1 auto; block-size: auto; min-block-size: 0; }')
    expect(css).toContain('.fw-rtp-viewer .nds-pdf-bar:not(:has(.nds-pdf-group)) { display: none; }')
    // the viewer no longer sizes the PdfViewer's page area by itself; the frame is never hand-sized (width through `width` only)
    const viewer = readFileSync(new URL('./view/FileViewer.tsx', import.meta.url), 'utf8')
    expect(viewer).not.toContain('height="min(68vh, 760px)"')
    expect(viewer).toContain('className="fw-rtp-viewer-win"')
    expect(css).not.toMatch(/\.fw-rtp-viewer-win[^{]*\{[^}]*(?:^|[\s;])(?:width|max-width|height|max-height):/m)
    // the foot walk and its wrapper are gone (nothing unused stays)
    expect(css).not.toContain('.fw-rtp-viewer-foot')
    expect(css).not.toContain('.fw-rtp-walk')
  })
})
