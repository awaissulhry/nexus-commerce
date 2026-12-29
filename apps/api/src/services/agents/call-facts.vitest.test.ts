import { describe, expect, it } from 'vitest'
import { getTool } from './tool-registry.js'
import { factsOfCall, type AgentTool } from './tool-types.js'

const facts = (name: string, args: Record<string, unknown>) => factsOfCall(getTool(name)!, args)

describe('what ONE request does, for the Approvals page and for Claude', () => {
  it('drafts stay in Nexus, "by itself" reaches buyers; a deleted automatic message does not come back', () => {
    expect(facts('run-automatic-messages', { action: 'drafts' })).toEqual({ openWorld: false, reversibility: 'partial' })
    expect(facts('run-automatic-messages', { action: 'by-itself' })).toEqual({ openWorld: true, reversibility: 'partial' })
    expect(facts('set-automatic-message', { action: 'delete' }).reversibility).toBe('none')
    expect(facts('set-automatic-message', { action: 'change' }).reversibility).toBe('partial')
  })
  it('a check that throws says the facts of the kind, the wider ones', () => {
    const tool = { openWorld: true, reversibility: 'none', consequencesFor: () => { throw new Error('broken') } } as unknown as AgentTool
    expect(factsOfCall(tool, {})).toEqual({ openWorld: true, reversibility: 'none' })
  })
})
