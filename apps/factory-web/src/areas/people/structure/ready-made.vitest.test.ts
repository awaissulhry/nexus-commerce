import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { lastOnly } from '../../../lib/last-only/last-only'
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

  it('a slow answer of the site before is never drawn after another site was picked, also for the same structure', async () => {
    const ask = lastOnly()
    const drawn: string[] = []
    const answer = (site: string, ms: number) => {
      const isLast = ask()
      return new Promise<void>((done) => setTimeout(() => (isLast() && drawn.push(site), done()), ms))
    }
    const slow = answer('site A', 20)
    ask() // another site is picked: nothing asked before counts any more
    await Promise.all([slow, answer('site B', 1)])
    expect(drawn).toEqual(['site B'])
    const page = readFileSync(new URL('./StructurePage.tsx', import.meta.url), 'utf8')
    expect(page).toMatch(/onSite=\{\(id\) => \{\s*lastAsked\(\)/)
    expect(page.slice(page.indexOf('const pickReady ='), page.indexOf('const doReady ='))).not.toContain('current.pick === kind')
  })
})
