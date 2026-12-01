import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Landmark, SlidersHorizontal } from 'lucide-react'
import { messagesFor } from '../../i18n/messages'
import { I18nProvider } from '../../i18n/provider'
import type { ViewerFile } from './model'
import { FileViewer, type FileViewerAction, type FileViewerProps } from './view/FileViewer'

// The DS Modal draws in place here (as viewer-owr-s1-21's mock): its head, body and foot read where the DS puts them.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, headerActions, children, footer, className }: { open: boolean; title?: ReactNode; subtitle?: ReactNode; headerActions?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string }) =>
    open
      ? createElement(
          'section',
          { role: 'dialog', className: `nds-modal ${className ?? ''}` },
          createElement('div', { className: 'nds-modal-h' }, createElement('div', { className: 'nds-modal-hl' }, createElement('div', { className: 't' }, title), createElement('div', { className: 'sub' }, subtitle)), headerActions != null ? createElement('div', { className: 'nds-modal-h-actions' }, headerActions) : null),
          createElement('div', { className: 'nds-modal-b' }, children),
          footer != null ? createElement('div', { className: 'nds-modal-f' }, footer) : null,
        )
      : null
  return { ...actual, Modal }
})

/**
 * owr-s2-41 step 1 (S1's YES, LF2/shared-asks.md 2026-12-01 09:44; prototype dl.js:80 `fileViewer` mfoot) — the ONE viewer takes the
 * host's acts on the file shown, OPTIONAL and additive: "Versions and details…" before "Show in the chat", "Open Money" after it, Download
 * the ONE filled button at the right; absent = the viewer as before. Written to run once at READY.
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

const draw = (props: Partial<FileViewerProps> & Pick<FileViewerProps, 'files' | 'index'>) =>
  renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(FileViewer, { walk: 'all', onIndex: () => undefined, onClose: () => undefined, onDownload: () => undefined, ...props })))
const foot = (html: string) => {
  const at = html.indexOf('class="nds-modal-f"')
  return at < 0 ? '' : html.slice(at)
}

const DETAILS: FileViewerAction = { key: 'details', label: 'Versions and details…', icon: SlidersHorizontal, onPress: () => undefined }
const MONEY: FileViewerAction = { key: 'money', label: 'Open Money', icon: Landmark, onPress: () => undefined, afterChat: true }

describe('owr-s2-41 step 1 — the viewer\'s host acts (S1\'s yes)', () => {
  it('in the design\'s order: Versions and details… · Show in the chat · Open Money · the grow · Download (the ONE filled button)', () => {
    const html = foot(draw({ files: [file({ messageId: 'm1' })], index: 0, onGoToMessage: () => undefined, actions: () => [MONEY, DETAILS] }))
    const at = (words: string) => html.indexOf(words)
    expect(at('Versions and details…')).toBeGreaterThan(-1)
    expect(at('Versions and details…')).toBeLessThan(at('Show in the chat'))
    expect(at('Show in the chat')).toBeLessThan(at('Open Money'))
    expect(at('Open Money')).toBeLessThan(at('grow fw-rtp-grow'))
    expect(at('grow fw-rtp-grow')).toBeLessThan(at('Download'))
    expect(html.match(/nds-btn primary/g)).toHaveLength(1)
  })
  it('asked for the file SHOWN: a file the host gives no act draws none', () => {
    const acts = (shown: ViewerFile) => (shown.id === 'inv' ? [MONEY] : [])
    expect(foot(draw({ files: [file({ id: 'inv', name: 'TD01.pdf' })], index: 0, actions: acts }))).toContain('Open Money')
    const plain = foot(draw({ files: [file({ id: 'other' })], index: 0, actions: acts }))
    expect(plain).not.toContain('Open Money')
    expect(plain).toContain('Download')
  })
  it('absent = the viewer as before: no host button; a held file with nothing to show in the chat still has NO foot', () => {
    expect(foot(draw({ files: [file({})], index: 0 }))).not.toContain('Versions and details…')
    const held = draw({ files: [file({ status: 'QUARANTINED', quarantineReason: 'scan_pending' })], index: 0 })
    expect(held).not.toContain('class="nds-modal-f"')
  })
  it('a held file with a host act has a foot with that act (never an empty grey band, never a lost door)', () => {
    const held = foot(draw({ files: [file({ status: 'QUARANTINED', quarantineReason: 'scan_pending' })], index: 0, actions: () => [DETAILS] }))
    expect(held).toContain('Versions and details…')
    expect(held).not.toContain('Download')
  })
})
