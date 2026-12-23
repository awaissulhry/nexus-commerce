import { describe, expect, it } from 'vitest'
import { ownWordsOf } from './own-words'

type Repair = Parameters<typeof ownWordsOf>[1]
const repair = (over: Partial<Repair>): Repair => ({ id: 'r1', channel: 'OFFICE', problem: 'Text on the repair.', workWanted: 'Work on the repair.', returnLineId: null, complaintId: null, ...over })
const words = (row: Repair, found: { history?: readonly { action: string; after: unknown }[]; note?: string | null; complaint?: string } = {}) =>
  ownWordsOf(
    {
      auditLog: { findMany: () => Promise.resolve(found.history ?? []) },
      returnLine: { findUnique: () => Promise.resolve({ reasonNote: found.note ?? null }) },
      complaint: { findUnique: () => Promise.resolve(found.complaint === undefined ? null : { description: found.complaint }) },
    } as unknown as Parameters<typeof ownWordsOf>[0],
    row,
  )
const none = { problem: null, workWanted: null }

describe('whose words a repair holds', () => {
  it('asked by the customer: the request as it was sent; with no history of it only while nobody changed the repair', async () => {
    const sent = { action: 'repairsDepth.request', after: { problem: 'The zip is stuck.', workWanted: null } }
    const changed = { action: 'repairs.change', after: { problem: 'Text on the repair.' } }
    expect(await words(repair({ channel: 'PORTAL' }), { history: [sent, changed] })).toEqual({ problem: 'The zip is stuck.', workWanted: null })
    expect(await words(repair({ channel: 'LINK' }))).toEqual({ problem: 'Text on the repair.', workWanted: 'Work on the repair.' })
    expect(await words(repair({ channel: 'LINK' }), { history: [changed] })).toEqual(none)
  })
  it('from a return: the note on its line, or nothing; from a complaint: only when the repair says the same', async () => {
    expect(await words(repair({ returnLineId: 'l1' }), { note: ' The seam is open. ' })).toEqual({ problem: 'The seam is open.', workWanted: null })
    expect(await words(repair({ returnLineId: 'l1' }), { note: null })).toEqual(none)
    expect(await words(repair({ complaintId: 'c1' }), { complaint: 'Text on the repair.' })).toEqual({ problem: 'Text on the repair.', workWanted: null })
    expect(await words(repair({ complaintId: 'c1' }), { complaint: 'Something else.' })).toEqual(none)
  })
  it('typed in the office: only while the last who wrote it knew that the customer reads it', async () => {
    const made = (reads?: string[]) => ({ action: 'repairs.create', after: { number: 'REP-1', ...(reads ? { customerReads: reads } : {}) } })
    const wrote = (field: string, reads?: string[]) => ({ action: 'repairs.change', after: { [field]: 'x', ...(reads ? { customerReads: reads } : {}) } })
    const both = { problem: 'Text on the repair.', workWanted: 'Work on the repair.' }
    expect(await words(repair({}))).toEqual(none)
    expect(await words(repair({}), { history: [made()] })).toEqual(none)
    expect(await words(repair({}), { history: [made(['problem', 'workWanted'])] })).toEqual(both)
    expect(await words(repair({}), { history: [made(['problem']), wrote('workWanted', ['workWanted'])] })).toEqual(both)
    expect(await words(repair({}), { history: [made(['problem']), wrote('ownerId')] })).toEqual({ ...both, workWanted: null })
    expect(await words(repair({}), { history: [made(['problem']), wrote('problem')] })).toEqual(none)
    // From a return: the customer's own note until somebody writes for them.
    expect(await words(repair({ returnLineId: 'l1' }), { note: 'The seam is open.', history: [made([]), wrote('workWanted', ['workWanted'])] })).toEqual({ problem: 'The seam is open.', workWanted: 'Work on the repair.' })
    expect(await words(repair({ returnLineId: 'l1' }), { note: 'The seam is open.', history: [made([]), wrote('problem', ['problem'])] })).toEqual({ ...both, workWanted: null })
  })
})
