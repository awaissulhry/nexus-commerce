/** A busy database answers in words for people, in the one place that all routes pass (server-busy.ts). No database is needed here. */
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { installServerBusyReplies, SERVER_BUSY, SERVER_BUSY_READ } from './server-busy.js'

const RAW = '\nInvalid `prisma.stockLevel.findFirst()` invocation:\n\n\nTransaction API error: Unable to start a transaction in the given time.'
const app = Fastify()
beforeAll(async () => {
  installServerBusyReplies(app)
  app.post('/caught', async (_request, reply) => reply.code(500).send({ error: RAW, code: 'FAILED' }))
  app.post('/thrown', async () => { throw new Error(RAW) })
  app.post('/rows', async () => ({ ok: false, results: [{ id: 'a', ok: true }, { id: 'b', ok: false, error: RAW, current: 3 }] }))
  app.get('/read', async (_request, reply) => reply.code(500).send({ error: 'timeout exceeded when trying to connect' }))
  app.get('/log', async () => ({ items: [{ note: 'Transaction API error' }] }))
  app.post('/other', async (_request, reply) => reply.code(409).send({ error: 'Somebody changed it a moment ago.' }))
  app.post('/text', async (_request, reply) => reply.type('text/plain').send('Transaction API error, as a file'))
  await app.ready()
})
afterAll(() => app.close())
const call = async (method: 'GET' | 'POST', url: string) => { const r = await app.inject({ method, url }); return { status: r.statusCode, body: r.body.startsWith('{') ? r.json() : r.body } }

describe('a busy database', () => {
  it('🔴 is one sentence, whether the route caught the error, threw it, or put it on one row', async () => {
    expect(await call('POST', '/caught')).toEqual({ status: 500, body: { error: SERVER_BUSY, code: 'FAILED' } })
    expect(await call('POST', '/thrown')).toMatchObject({ status: 500, body: { message: SERVER_BUSY } })
    expect((await call('POST', '/rows')).body).toEqual({ ok: false, results: [{ id: 'a', ok: true }, { id: 'b', ok: false, error: SERVER_BUSY, current: 3 }] })
  })
  it('a read says nothing about saving; a list that only shows such a text, a file and every other error stay as they are', async () => {
    expect((await call('GET', '/read')).body).toEqual({ error: SERVER_BUSY_READ })
    expect((await call('GET', '/log')).body).toEqual({ items: [{ note: 'Transaction API error' }] })
    expect(await call('POST', '/other')).toEqual({ status: 409, body: { error: 'Somebody changed it a moment ago.' } })
    expect((await call('POST', '/text')).body).toBe('Transaction API error, as a file')
  })
})
