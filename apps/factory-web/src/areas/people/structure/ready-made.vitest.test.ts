import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render } from '../../../lib/record-thread/parts/testing'
import { ReadyMadeWindow } from './view/StructureWindows'

vi.mock('react-dom', async (original) => ({ ...(await original<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

describe('the ready-made structures', () => {
  it('a ready-made structure is of ONE site: with several and none chosen in the bar the window asks first, and the question always says which', () => {
    const api = readFileSync(new URL('./api.ts', import.meta.url), 'utf8')
    const sites = [
      { id: 's1', name: 'Demo plant 1' },
      { id: 's2', name: 'Demo plant 2' },
    ]
    const model = { open: true, pick: null, preview: null, reading: false, busy: false, problem: null }
    const none = () => undefined
    const drawn = (site: { id: string | null; sites: typeof sites } | null, more = {}) => render(createElement(ReadyMadeWindow, { model: { ...model, ...more, site }, onClose: none, onPick: none, onApply: none }))
    const asks = drawn({ id: null, sites })
    expect(asks).toContain('Which site?')
    expect(asks).toContain('Demo plant 2')
    expect(asks).not.toContain('With supervisors')
    expect(drawn({ id: 's2', sites })).toContain('With supervisors')
    const known = drawn(null)
    expect(known).toContain('With supervisors')
    expect(known).not.toContain('Which site?')
    // A question that was refused never says "Nothing changes".
    expect(drawn(null, { pick: 'SUPERVISORS', problem: 'problem.read' })).not.toContain('Nothing changes')
    expect(api).toMatch(/ready-made\/preview', \{ body: \{ kind, siteId \}/)
    expect(api).toMatch(/ready-made\/apply', \{ body: \{ kind, siteId \}/)
  })
})
