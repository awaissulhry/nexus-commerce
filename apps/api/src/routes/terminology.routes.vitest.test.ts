/** The word list of Settings: both kinds of words go in, change and come back (18, 25 December 2026). */
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rows = new Map<string, Record<string, unknown>>()
vi.mock('../db.js', () => ({
  default: {
    terminologyPreference: {
      create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `t${rows.size + 1}`, ...data }; rows.set(row.id, row); return row },
      findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        if (!rows.has(where.id)) throw Object.assign(new Error('gone'), { code: 'P2025' })
        const row = { ...rows.get(where.id)!, ...data }; rows.set(where.id, row); return row
      },
    },
  },
}))
vi.mock('../utils/settings-audit.js', () => ({ writeSettingsAudit: vi.fn(async () => undefined) }))
vi.mock('../services/ai/terminology.service.js', () => ({ listTerminology: async () => [...rows.values()] }))

const app = async () => { const f = Fastify(); await f.register((await import('./terminology.routes.js')).default); return f }
beforeEach(() => rows.clear())

describe('the word list', () => {
  it('a word to say, as before: without a kind it is USE', async () => {
    const r = await (await app()).inject({ method: 'POST', url: '/terminology', payload: { marketplace: 'it', language: 'IT', preferred: ' Giacca ', avoid: ['Giubbotto', ' '], brand: null } })
    expect(r.json().item).toMatchObject({ marketplace: 'IT', language: 'it', preferred: 'Giacca', avoid: ['Giubbotto'], kind: 'USE', english: null })
  })
  it('a word that is never said needs no word in its place, but it needs itself', async () => {
    const f = await app()
    const ok = await f.inject({ method: 'POST', url: '/terminology', payload: { marketplace: 'DE', language: 'de', kind: 'AVOID', preferred: '', avoid: ['unzerstörbar'], english: 'indestructible' } })
    expect([ok.statusCode, ok.json().item]).toMatchObject([200, { kind: 'AVOID', preferred: '', avoid: ['unzerstörbar'], english: 'indestructible' }])
    const no = await f.inject({ method: 'POST', url: '/terminology', payload: { marketplace: 'DE', language: 'de', kind: 'AVOID', preferred: 'x', avoid: [] } })
    expect([no.statusCode, no.json().error]).toEqual([400, 'Give the word, the market and the language.'])
    expect((await f.inject({ method: 'POST', url: '/terminology', payload: { marketplace: 'DE', language: 'de', preferred: '' } })).statusCode).toBe(400)
  })
  it('a change never leaves a row without its word, and leaves the kind alone when nobody names it', async () => {
    const f = await app()
    rows.set('t1', { id: 't1', kind: 'AVOID', preferred: '', avoid: ['top'], marketplace: 'IT', language: 'it' })
    expect((await f.inject({ method: 'PATCH', url: '/terminology/t1', payload: { language: 'en' } })).json().item).toMatchObject({ kind: 'AVOID', language: 'en', avoid: ['top'] })
    expect((await f.inject({ method: 'PATCH', url: '/terminology/t1', payload: { avoid: [] } })).statusCode).toBe(400)
    expect((await f.inject({ method: 'PATCH', url: '/terminology/t1', payload: { kind: 'USE' } })).statusCode).toBe(400)
    expect((await f.inject({ method: 'PATCH', url: '/terminology/none', payload: { language: 'en' } })).statusCode).toBe(404)
  })
})
