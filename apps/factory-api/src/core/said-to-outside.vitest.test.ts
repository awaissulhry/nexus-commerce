import Fastify, { type FastifyInstance } from 'fastify'
import { ConflictError } from '@nexus/factory-domain/core/errors'
import { StaleVersionError } from './command'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TOO_MANY_LOOKS } from '../platform/auth/token-gate'
import { ApiError, installErrorHandling, sendError } from './errors'
import { PUBLIC, type RouteManifestEntry } from './manifest'
import { installSaidIn } from './said-in'

/** One refusal of the common ground, asked by our own people and by an outsider: the same place, the same English, "tu" or "voi". */
let app: FastifyInstance

const door = (url: string, manifest: RouteManifestEntry | undefined, audience?: string, refusal: () => Error = () => new StaleVersionError('Party', 'x', 3, 2)) =>
  app.get(url, { ...(manifest ? { config: { manifest } } : {}) }, async (request) => {
    if (audience) (request as { factoryContext?: unknown }).factoryContext = { audience }
    throw refusal()
  })

beforeAll(async () => {
  app = Fastify()
  installSaidIn(app)
  installErrorHandling(app)
  const PUBLIC_DOOR = { audiences: PUBLIC, permission: PUBLIC, scope: 'none' } as const
  door('/parties/one', { audiences: ['office'], permission: 'signed-in', scope: 'tenant' }, 'office')
  door('/both/one', { audiences: ['office', 'partner'], permission: 'signed-in', scope: 'tenant' }, 'office')
  door('/both/two', { audiences: ['office', 'partner'], permission: 'signed-in', scope: 'tenant' }, 'partner')
  door('/portal/me', { audiences: ['partner'], permission: 'signed-in', scope: 'party' }, 'partner')
  door('/links/one', { audiences: ['link'], permission: 'signed-in', scope: 'party' }, 'link')
  // The gate in front of the tokens refuses before anybody is known: the route says who reads it.
  const tooMany = () => new ApiError('rate_limited', TOO_MANY_LOOKS)
  door('/parties/many', { audiences: ['office'], permission: 'signed-in', scope: 'tenant' }, undefined, tooMany)
  door('/portal/many', { audiences: ['partner'], permission: 'signed-in', scope: 'party' }, undefined, tooMany)
  door('/links/many', { audiences: ['link'], permission: 'signed-in', scope: 'party' }, undefined, tooMany)
  door('/portal/signin/start', PUBLIC_DOOR)
  door('/auth/office/password', PUBLIC_DOOR)
  app.get('/portal/none', { config: { manifest: { audiences: ['partner'], permission: 'signed-in', scope: 'party' } } }, async (_request, reply) => sendError(reply, 'unauthenticated'))
  app.get('/portal/own', { config: { manifest: { audiences: ['partner'], permission: 'signed-in', scope: 'party' } } }, async () => {
    throw new ConflictError('This order is closed.', 'Questo ordine è chiuso.')
  })
  await app.ready()
})
afterAll(() => app.close())

const said = async (url: string) => (await app.inject({ method: 'GET', url })).json().error

describe('an outsider reads "voi" where our own people read "tu"', () => {
  it.each([
    ['/parties/one', 'li hai letti', 'Ricarica la pagina'],
    ['/both/one', 'li hai letti', 'Ricarica la pagina'],
    ['/auth/office/password', 'li hai letti', 'Ricarica la pagina'],
    ['/both/two', 'li avete letti', 'Ricaricate la pagina'],
    ['/portal/me', 'li avete letti', 'Ricaricate la pagina'],
    ['/links/one', 'li avete letti', 'Ricaricate la pagina'],
    ['/portal/signin/start', 'li avete letti', 'Ricaricate la pagina'],
  ])('%s', async (url, read, again) => {
    const error = await said(url)
    expect(error.words.it).toContain(read)
    expect(error.words.it).toContain(again)
    expect(error.words.en).toBe(error.message)
    expect(error.issues[0].words.it).toBe('La versione di adesso è 3.')
  })

  it('too many people at the gate of the tokens: one English sentence, two Italian ones', async () => {
    const en = 'Too many people are being checked at the moment. Try again in a minute; you stay signed in.'
    expect(await said('/parties/many')).toMatchObject({ code: 'rate_limited', message: en, words: { en, it: 'Adesso controlliamo troppe persone insieme. Riprova tra un minuto: resti nell’app.' } })
    for (const url of ['/portal/many', '/links/many']) expect(await said(url), url).toMatchObject({ code: 'rate_limited', message: en, words: { en, it: 'Adesso controlliamo troppe persone insieme. Riprovate tra un minuto: restate nell’app.' } })
  })

  it('an answer before a route runs, and a sentence that is the same for both', async () => {
    // A sentence of the answer's code has no words of its own: the page says it (factory-web lib/api/errors).
    expect(await said('/portal/none')).toMatchObject({ code: 'unauthenticated', message: 'Sign in first.' })
    expect((await said('/portal/own')).words.it).toBe('Questo ordine è chiuso.')
  })
})
