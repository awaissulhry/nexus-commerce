/** The key of a shared report does not stand in the log: real requests on a real server, every line it writes. The keys are made up. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { LOG_LINES, withoutKeys } from './log-lines.js'

const KEY = 'w.business-a.Zk3vQ8sT1uYxWc5nBm7LpR2dFh9JgA0eKiOq4XyUtSr', KEPT = 'w.busi'
async function lines(go: (app: ReturnType<typeof Fastify>) => Promise<unknown>): Promise<string[]> {
  const said: string[] = [], app = Fastify({ logger: { ...LOG_LINES, stream: { write: (line: string) => { said.push(line) } } } })
  app.get('/api/advertising/reporting/public/share/:token', async (request) => { request.log.error({ err: new Error(`no answer from ${request.url}`) }, 'it broke'); return { ok: true } })
  app.get('/api/other/:id', async () => ({ ok: true }))
  await go(app); await app.close(); return said
}
describe('the log of the API', () => {
  it('🔴 holds 6 characters of the key of a shared report: in the address, in "not found", in the words of a fault', async () => {
    const at = `/api/advertising/reporting/public/share/${KEY}`, said = await lines(async (app) => { await app.inject({ url: at }); await app.inject({ url: `${at}?again=1` }); await app.inject({ url: `${at}/more` }); await app.inject({ method: 'POST', url: at }) })
    expect(said.filter((l) => l.includes(KEY.slice(0, 7)))).toEqual([]); expect(said.filter((l) => l.includes(`/public/share/${KEPT}…`)).length).toBeGreaterThanOrEqual(8)
    // Each is still one object that a reader of the log can take apart.
    expect(said.every((l) => typeof JSON.parse(l).level === 'number')).toBe(true); expect(said.some((l) => /not found/.test(JSON.parse(l).msg))).toBe(true)
  })
  it('the address of the page too, and nothing else changes', async () => {
    expect(withoutKeys(`"referer":"https://web.example.test/shared/report/${KEY}"}`)).toBe(`"referer":"https://web.example.test/shared/report/${KEPT}…"}`)
    const said = await lines((app) => app.inject({ url: '/api/other/abcdefghijklmnop?x=1' })); expect(said.some((l) => JSON.parse(l).req?.url === '/api/other/abcdefghijklmnop?x=1')).toBe(true)
  })
  it('and the server writes its log with it', () => expect(readFileSync(path.join(__dirname, '../index.ts'), 'utf8').match(/\blogger: [^,}]+/g)).toEqual(['logger: LOG_LINES']))
})
