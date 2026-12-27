import Fastify from 'fastify'
import { expect, it } from 'vitest'
import { installPlainQuery } from './plain-query.js'

it('a zero byte is refused with words; of a search that stands there twice the first one counts; a filter keeps its list', async () => {
  const app = Fastify()
  installPlainQuery(app)
  app.get('/x', async (request) => request.query)
  expect((await app.inject('/x?q=a%00b')).json()).toMatchObject({ code: 'BAD_ADDRESS' })
  expect((await app.inject('/x?q=a%00b')).statusCode).toBe(400)
  expect((await app.inject('/x?q=a&q=b&channel=EBAY&channel=ETSY&page=2')).json()).toEqual({ q: 'a', channel: ['EBAY', 'ETSY'], page: '2' })
  await app.close()
})
