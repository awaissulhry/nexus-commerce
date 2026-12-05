import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { submitProjectOf, type ProjectChoice } from './model'

/**
 * owr-b-85 (browser run 47475679674, th5-projects, "sales … links A's sample round from Samples"): typing in the dialog's search reloads
 * the list 300 ms after the last key; a press of Add in that moment (the list "Loading…") was dropped without a word — no call, no
 * words, and the dialog looked ready again once the list came back. Now the press sends to the project picked.
 */

const PRJ: ProjectChoice = { id: 'prj-1', number: 'PRJ-26-001', name: 'Alpha FW27 airbag line (made up)', status: 'ACTIVE', party: 'Brand Alpha' } as ProjectChoice
const OTHER: ProjectChoice = { ...PRJ, id: 'prj-2', number: 'PRJ-26-002', name: 'Another (made up)' } as ProjectChoice

describe('Add sends to the project picked, even while the list reloads', () => {
  it('the list shown: the picked project from it', () => {
    expect(submitProjectOf({ picked: 'prj-1', projects: { status: 'ready', items: [OTHER, PRJ] } }, null)).toBe(PRJ)
  })

  it('the list reloading (a search typed just before the press): the project remembered at the pick', () => {
    expect(submitProjectOf({ picked: 'prj-1', projects: { status: 'loading' } }, PRJ)).toBe(PRJ)
  })

  it('never another project: a remembered one that is no longer the pick sends nothing', () => {
    expect(submitProjectOf({ picked: 'prj-1', projects: { status: 'loading' } }, OTHER)).toBeNull()
    expect(submitProjectOf({ picked: null, projects: { status: 'loading' } }, PRJ)).toBeNull()
  })

  it('a list that came back without the picked project sends nothing (the reload cleared the pick)', () => {
    expect(submitProjectOf({ picked: 'prj-1', projects: { status: 'ready', items: [OTHER] } }, PRJ)).toBeNull()
  })

  it('the hook no longer drops a press while the list loads, and remembers the pick', () => {
    const hook = readFileSync(fileURLToPath(new URL('./use-add-to-project.ts', import.meta.url)), 'utf8')
    expect(hook).not.toContain("now.projects.status !== 'ready') return")
    expect(hook).toContain('submitProjectOf(now, pickedChoice.current)')
    expect(hook).toMatch(/onPick: \(projectId\) => \{[\s\S]*pickedChoice\.current = /)
  })
})
