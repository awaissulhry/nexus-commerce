import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { LastLabels } from '../../../lib/garment-labels-pdf'
import type { UndoEntry } from './store'
import { UndoBar } from './view/UndoBar'

/** Beside "B is released": the labels of THAT basket again, never of the one released before it (a wrong size on a safety garment). */
const last = vi.hoisted(() => ({ value: null as LastLabels | null }))
vi.mock('../../../lib/garment-labels-pdf', () => ({ useLastLabels: (of: string | null) => (last.value && last.value.of === of ? last.value : null) }))
const released = (releaseId: string, code: string): UndoEntry => ({ kind: 'release', releaseId, bundleId: `b-${releaseId}`, code }) as unknown as UndoEntry
const bar = (entry: UndoEntry) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor-basket', 'floor-counts', 'floor-tasks', 'floor']) }, createElement(UndoBar, { model: { entry, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined })))

describe('the bar after a release', () => {
  it('offers the labels of its own release by their name, and none of another one', () => {
    last.value = { of: 'release:a', name: 'B-0001', count: 6, ids: ['x'], at: Date.now(), came: true, again: async () => true }
    expect(bar(released('a', 'BN-32-0001-1'))).toContain('Print the 6 labels of B-0001 again')
    const other = bar(released('b', 'BN-32-0002-1'))
    expect(other).toContain('Undo')
    expect(other).not.toMatch(/Print the/)
  })
})
