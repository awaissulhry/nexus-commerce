import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** The door of "Send only the photos" of many products: what it lets in. The service behind it is a stand-in. */
const many = vi.hoisted(() => ({ planPhotosMany: vi.fn(async () => ({ families: [], missing: [] })), startPhotosMany: vi.fn(async () => ({ started: [], refused: [] })), readPhotosMany: vi.fn(async () => ({})), stopPhotosMany: vi.fn(async () => ({})), retryPhotosMany: vi.fn(async () => ({ started: 0, refused: [] })), listPhotosMany: vi.fn(async () => []) }))
vi.mock('../../services/images/photos-many.service.js', () => ({ MANY_AT_ONCE: 20, ...many }))
vi.mock('../../db.js', () => ({ default: {} }))
import { mediaPhotosRoutes } from './media-photos.routes.js'
const app = Fastify()
beforeAll(async () => { await app.register(mediaPhotosRoutes, { prefix: '/api' }) })
const post = async (url: string, payload: object) => (await app.inject({ method: 'POST', url: `/api/media/photos-many${url}`, payload }))
const press = '00000000-0000-4000-8000-000000000001', place = { key: 'LISTING:EBAY:IT:a:', seen: 'x' }, family = { id: 'p1', places: [place] }
beforeEach(() => { for (const f of Object.values(many)) f.mockClear() })
afterAll(() => app.close())

describe('only the photos of many products', () => {
  it('takes 20 products in one question; none, more, or a wrong key is refused before anything is read', async () => {
    expect((await post('/plan', { ids: Array.from({ length: 20 }, (_, i) => `p${i}`) })).statusCode).toBe(200)
    for (const ids of [[], Array.from({ length: 21 }, (_, i) => `p${i}`)]) expect((await post('/plan', { ids })).statusCode).toBe(422)
    for (const body of [{ press: 'x', families: [family] }, { press, families: [] }, { press, families: [{ id: 'p1', places: [] }] }, { press, families: [{ id: 'p1', places: [{ key: place.key }] }] }]) expect((await post('', body)).statusCode).toBe(422)
    expect(many.planPhotosMany).toHaveBeenCalledTimes(1); expect(many.startPhotosMany).not.toHaveBeenCalled()
  })
  it('never takes photos off: that is a tick of the Images page, where a person sees them', async () => {
    expect((await post('', { press, families: [{ id: 'p1', places: [{ ...place, takeOff: true }] }] })).statusCode).toBe(422)
    expect((await post('', { press, families: [family] })).statusCode).toBe(202)
    expect(many.startPhotosMany).toHaveBeenCalledWith({ press, families: [family] }, null)
  })
  it('stops and tries again only a press by its own key', async () => {
    expect((await post('/not-a-press/stop', {})).statusCode).toBe(422)
    expect((await post(`/${press}/stop`, {})).statusCode).toBe(200)
    expect((await post(`/${press}/retry`, { what: 'ALL', ids: ['p1'] })).statusCode).toBe(422)
    expect((await post(`/${press}/retry`, { what: 'FAILED', ids: ['p1'] })).statusCode).toBe(202)
    expect(many.stopPhotosMany).toHaveBeenCalledTimes(1); expect(many.retryPhotosMany).toHaveBeenCalledTimes(1)
  })
})
