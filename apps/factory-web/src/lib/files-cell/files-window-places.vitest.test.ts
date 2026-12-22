import { createElement } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// The design system's dialog portals into <body> once hydrated: draw it in place.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))

import { render } from '../record-thread/parts/testing'
import type { CellFile } from './model'
import { FilesWindow } from './view/FilesWindow'

const noop = () => undefined
const file = (over: Partial<CellFile> & { id: string }): CellFile => ({ name: `${over.id}.pdf`, contentType: 'application/pdf', sizeBytes: 1000, status: 'AVAILABLE', canChange: null, ...over })

describe('a made-to-measure line has two places: the design is never body data', () => {
  const draw = (over: Record<string, unknown>) => {
    const props = { title: 'T', files: [], uploads: [], door: { onFiles: noop }, addHeld: null, filesInOrder: 0, onClose: noop, ...over } as unknown as Parameters<typeof FilesWindow>[0]
    return render(createElement(FilesWindow, props))
  }
  beforeAll(() => {
    vi.stubGlobal('document', { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [], addEventListener: noop, removeEventListener: noop })
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
  })
  afterAll(() => vi.unstubAllGlobals())
  it('any other line: one place, no word of measurements', () => {
    expect(draw({})).not.toContain('The measurements')
  })
  it('made to measure: the design and the measurements, each named; a sent order takes the measurements only', () => {
    const both = draw({ onMeasures: noop })
    expect(both).toContain('aria-label="The design"')
    expect(both).toContain('aria-label="The measurements"')
    const sent = draw({ onMeasures: noop, door: {} })
    expect(sent).not.toContain('aria-label="The design"')
    expect(sent).toContain('aria-label="The measurements"')
  })
  it('a measurement sheet says what it is in the list; a design says nothing more than its name', () => {
    expect(draw({ files: [file({ id: 'sheet', personal: true, status: 'AVAILABLE' })] })).toContain('The measurements')
    expect(draw({ files: [file({ id: 'design', status: 'AVAILABLE' })] })).not.toContain('The measurements')
  })
})
