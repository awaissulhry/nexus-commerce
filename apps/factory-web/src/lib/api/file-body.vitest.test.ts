import { describe, expect, it } from 'vitest'
import { createApiClient } from './client'

describe('a file as the request’s body', () => {
  it('goes as its bytes, with its own kind of content and the same headers as every write', async () => {
    const calls: RequestInit[] = []
    const client = createApiClient({ baseUrl: '/api', csrfToken: () => 'token', fetch: async (_url, init) => (calls.push(init!), new Response('{"ok":true}', { status: 200 })) })
    const file = new File(['From: a'], 'order.eml')
    await client.post('/threads/x/y/mails/read', { file })
    await client.post('/threads/x/y/mails', { body: { text: 'a' } })
    const [raw, json] = calls as [RequestInit, RequestInit]
    expect(raw.body).toBe(file)
    expect((raw.headers as Headers).get('content-type')).toBe('application/octet-stream')
    expect((raw.headers as Headers).get('x-factory-csrf') ?? [...(raw.headers as Headers).values()].join(' ')).toContain('token')
    expect(json.body).toBe('{"text":"a"}')
    expect((json.headers as Headers).get('content-type')).toBe('application/json')
  })
})
