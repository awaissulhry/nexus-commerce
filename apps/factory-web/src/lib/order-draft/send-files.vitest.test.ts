import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrderDraftPort } from './api-port'
import type { DraftRecord } from './schema'
import { sendDraftFiles } from './send-files'
import type { UploadRow } from './view/files'

/** Session 2 — files onto a draft (both doors, the New order window and the request's own page): one after the other, each with its own answer. Made-up data only. */

const PRESIGNED = { method: 'PUT' as const, url: 'https://store.example.com/put/1', headers: {}, expiresAt: '2026-12-17T11:00:00Z' }
const requestWith = (files: number): DraftRecord['request'] => ({ id: 'req-1', files: { logos: [], references: Array.from({ length: files }, (_, at) => ({ id: `f-${at}`, lineId: null })), sheets: [] } }) as unknown as DraftRecord['request']

function run(request: DraftRecord['request'], files: File[], refuses: readonly string[] = [], made: Readonly<Record<string, { status: string; held?: boolean }>> = {}) {
  const calls: string[] = []
  const port = {
    announceFile: async (id: string, body: { part: string; lineId?: string; originalName: string; contentType: string }) => {
      calls.push(`announce ${id} ${body.part} ${body.lineId ?? '-'} ${body.originalName} ${body.contentType}`)
      if (refuses.includes(body.originalName)) throw new Error('no')
      return { file: { id: `new ${body.originalName}` }, upload: PRESIGNED }
    },
    completeFile: async (_id: string, fileId: string) => (calls.push(`complete ${fileId}`), { id: fileId, ...(made[fileId] ?? { status: 'AVAILABLE', held: false }) }),
  } as unknown as OrderDraftPort
  let rows: UploadRow[] = []
  const done = sendDraftFiles({
    port,
    request,
    part: 'REFERENCE',
    lineId: 'line-1',
    files,
    onRows: (change) => {
      rows = change(rows)
    },
    words: { full: 'full', problem: (key) => key, failure: () => 'did not go' },
  })
  return done.then(() => ({ calls, rows: rows.map((row) => `${row.name} ${row.lineId} ${row.state} ${row.failure ?? ''}`.trim()) }))
}

afterEach(() => vi.unstubAllGlobals())

describe('files onto a draft', () => {
  it('each goes up by the three steps; a page never does; one that does not go says why and stops no other', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const answer = await run(requestWith(0), [new File(['x'], 'back.png', { type: 'image/png' }), new File(['x'], 'page.html', { type: 'text/html' }), new File(['x'], 'lost.pdf', { type: 'application/pdf' }), new File(['x'], 'logo.pdf', { type: 'application/pdf' })], ['lost.pdf'])
    expect(answer.calls).toEqual([
      'announce req-1 REFERENCE line-1 back.png image/png',
      'complete new back.png',
      'announce req-1 REFERENCE line-1 lost.pdf application/pdf',
      'announce req-1 REFERENCE line-1 logo.pdf application/pdf',
      'complete new logo.pdf',
    ])
    expect(answer.rows).toEqual(['page.html line-1 failed files.problem.page', 'lost.pdf line-1 failed did not go'])
  })

  it('one that did not arrive whole, or is not safe, says so; one that the virus check still looks at is on its way; an older answer says nothing new', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const png = (name: string) => new File(['x'], name, { type: 'image/png' })
    const answer = await run(requestWith(0), [png('half.png'), png('checked.png'), png('older.png'), png('good.png')], [], {
      'new half.png': { status: 'QUARANTINED', held: false },
      'new checked.png': { status: 'QUARANTINED', held: true },
      'new older.png': { status: 'QUARANTINED' },
    })
    expect(answer.rows).toEqual(['half.png line-1 failed files.problem.bad'])
  })

  it('a full draft takes no more: the file over the cap says so and is never announced', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const answer = await run(requestWith(49), [new File(['x'], 'one.png', { type: 'image/png' }), new File(['x'], 'two.png', { type: 'image/png' })])
    expect(answer.calls.filter((call) => call.startsWith('announce'))).toHaveLength(1)
    expect(answer.rows).toEqual(['two.png line-1 failed full'])
  })
})
