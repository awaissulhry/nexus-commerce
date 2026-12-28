import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.test' }))

describe('the question "does Nexus answer?"', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('🔴 its answer is read to the end: an answer nobody reads keeps the call open in the browser', async () => {
    const answers = [new Response('{"error":"No session"}', { status: 401, headers: { 'content-type': 'application/json' } })]
    vi.stubGlobal('fetch', vi.fn(async () => answers[0]))
    const { nexusAnswers } = await import('./nexus-answers')
    nexusAnswers.note('doubt')
    await vi.waitFor(() => expect(answers[0].bodyUsed).toBe(true))
    expect(nexusAnswers.state().lost).toBeNull()
  })
})
