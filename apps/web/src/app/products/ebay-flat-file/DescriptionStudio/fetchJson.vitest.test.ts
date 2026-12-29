import { expect, it } from 'vitest'
import { serverReason } from './fetchJson'

it('shows the sentence of the server, never the name of the status', () => {
  expect(serverReason({ statusCode: 500, error: 'Internal Server Error', message: 'The account must sign in again.' }, 'x')).toBe('The account must sign in again.')
  expect(serverReason({ error: 'A theme named "Clean" already exists' }, 'x')).toBe('A theme named "Clean" already exists')
  expect(serverReason({ statusCode: 500, error: 'Internal Server Error' }, 'Try again.')).toBe('Try again.')
  expect(serverReason(null, 'Try again.')).toBe('Try again.')
})
