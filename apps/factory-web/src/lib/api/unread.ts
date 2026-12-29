import { isApiError } from './errors'

/**
 * A question beside the main one that may be answered with "you may not see this": then the page goes on with `without`. Any OTHER failure (no
 * network, the server away) is no answer, so it stays a failure and the page says "could not be read, try again" — never an empty list that looks
 * like the truth.
 */
export const orWithout = <Value, Without>(read: Promise<Value>, without: Without): Promise<Value | Without> =>
  read.catch((error: unknown) => {
    if (isApiError(error) && error.kind === 'forbidden') return without
    throw error
  })
