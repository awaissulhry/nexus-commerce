import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../i18n/messages'
import { I18nProvider } from '../../i18n/provider'
import type { ViewerFile } from './model'
import { FileViewer, type FileViewerProps } from './view/FileViewer'

// The DS Modal opens only in a browser (after hydration, in a portal): here it draws in place (as viewer-owr-s1-21's own mock).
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
 * owr-s1-33 (the lead's look find, 2026-12-02): the portal's "Open big" on a JPG design file (its bytes fetched by this browser: a `blob:`
 * address, portal/customer/orders/mockup-big.ts) said "An inline preview is unavailable for this image" — the DS Lightbox's MediaPreview
 * takes only http(s) and data-image addresses (packages/ui mediaUrl). Such a picture is drawn whole in the viewer's own window.
 */
const picture = (src: string): ViewerFile => ({
  id: 'f-design',
  name: 'look-suit-3-design.jpg',
  contentType: 'image/jpeg',
  kind: 'DOCUMENT',
  sizeBytes: 120_000,
  status: 'AVAILABLE',
  quarantineReason: null,
  src,
  downloadHref: null,
  mayOpen: true,
})
const draw = (props: Partial<FileViewerProps> & Pick<FileViewerProps, 'files' | 'index'>) =>
  renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(FileViewer, { onIndex: () => undefined, onClose: () => undefined, onDownload: () => undefined, ...props })))

describe('owr-s1-33 — a picture this browser fetched is drawn, never "An inline preview is unavailable"', () => {
  it('the portal\'s Open big (one file, no walk of every file): the JPG whole in the viewer\'s own window', () => {
    const html = draw({ files: [picture('blob:http://localhost:3300/design')], index: 0 })
    expect(html).toContain('<img class="fw-rtp-photo" src="blob:http://localhost:3300/design" alt="look-suit-3-design.jpg"/>')
    expect(html).not.toContain('An inline preview is unavailable')
  })
  it('a picture at an http(s) address still opens in the DS Lightbox (the chat\'s photos), never in this window', () => {
    expect(draw({ files: [picture('https://files.example/design.jpg')], index: 0 })).not.toContain('class="fw-rtp-photo"')
  })
  it('the rule, in the viewer: own bytes stay out of the Lightbox and are drawn in the window', () => {
    const view = readFileSync(new URL('./view/FileViewer.tsx', import.meta.url), 'utf8')
    expect(view).toContain("const ownBytes = photoReady && /^blob:/i.test(current?.src as string)")
    expect(view).toContain("const inLightbox = photoReady && walkAll !== 'all' && !ownBytes && !current?.locked")
    expect(view).toContain("(walkAll === 'all' || ownBytes) && show === 'photo' && typeof current.src === 'string'")
  })
})
