import { ConflictError, said, ValidationError } from '@nexus/factory-domain/core/errors'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { installErrorHandling } from './errors'
import { installSaidIn } from './said-in'

/** What one person was told is never found for another: a sentence is known in Italian in the request that said it, and there alone. */
const LINE = 'Made up: line 3 is closed.'
const RIGA = 'Inventato: la riga 3 è chiusa.'

describe('each request keeps its own sentences', () => {
  let app: FastifyInstance
  let inside: () => void = () => undefined
  let goOn: Promise<void> = Promise.resolve()
  beforeAll(async () => {
    app = Fastify({ logger: false })
    installErrorHandling(app)
    installSaidIn(app)
    // The sentence comes from a function; the handler waits, and refuses with the English one alone.
    app.post('/says', async () => {
      const message = said(LINE, RIGA)
      inside()
      await goOn
      throw new ValidationError(message, [{ path: 'body/line', message }])
    })
    // Another door has the same sentence in English only.
    app.post('/plain', async () => {
      await new Promise((resolve) => setImmediate(resolve))
      throw new ConflictError(LINE)
    })
    await app.ready()
  })
  afterAll(() => app.close())
  const post = async (url: string) => (await app.inject({ method: 'POST', url, payload: { some: 'body' } })).json().error as { message: string; words?: unknown; issues?: { words?: unknown }[] }

  it('finds the Italian for the one who was told, after its body was read and after a wait', async () => {
    expect(await post('/says')).toMatchObject({ message: LINE, words: { en: LINE, it: RIGA }, issues: [{ words: { en: LINE, it: RIGA } }] })
  })

  it('never for somebody else: not after it, not in the same moment', async () => {
    expect(await post('/plain')).not.toHaveProperty('words')
    let open: () => void = () => undefined
    goOn = new Promise((resolve) => void (open = resolve))
    const begun = new Promise<void>((resolve) => void (inside = resolve))
    const first = post('/says')
    await begun
    expect(await post('/plain')).not.toHaveProperty('words')
    open()
    expect(await first).toHaveProperty('words.it', RIGA)
    expect(await post('/plain')).not.toHaveProperty('words')
  })

  it('what is said when a file loads stays known to all', async () => {
    said('Made up: always closed.', 'Inventato: sempre chiuso.')
    const other = Fastify({ logger: false })
    installErrorHandling(other)
    installSaidIn(other)
    other.get('/', async () => {
      throw new ConflictError('Made up: always closed.')
    })
    expect((await other.inject('/')).json().error).toHaveProperty('words.it', 'Inventato: sempre chiuso.')
    await other.close()
  })
})
