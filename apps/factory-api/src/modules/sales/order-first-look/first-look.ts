import type { FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { mapError } from '../../../core/errors'
import { enterRoute } from '../../../core/manifest'
import type { firstLookContract } from './contract'
import { FACT_NAMES, FACTS, type FactName } from './facts'

type FirstLook = z.output<(typeof firstLookContract)['response'][200]>

const REFUSALS: readonly number[] = [403, 404, 409]
/** How many facts are read at a moment: each reads in a scope of its own, and the pool's connections are everybody's. */
const AT_ONCE = 3

/**
 * The small facts of one order, a few at a time, each behind its own rights (facts.ts). One that fails is left out and said in the log; the others
 * arrive. Who may not read the order itself (its links have the order's own door) is refused as there, and that refusal stands in the security log.
 */
export async function firstLook(request: FastifyRequest, orderId: string): Promise<FirstLook> {
  const context = request.factoryContext!
  const answers = new Map<FactName, unknown>()
  let shut: { readonly error: unknown } | null = null
  const queue = [...FACT_NAMES]
  const readSome = async (): Promise<void> => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const { entry, read } = FACTS[name]
      try {
        enterRoute(entry, context)
        answers.set(name, { value: await read(request, orderId) })
      } catch (error) {
        const { status, code } = mapError(error, context.audience)
        if (REFUSALS.includes(status)) {
          if (name === 'links') shut = { error }
          answers.set(name, { refused: { status, code } })
        } else request.log.warn({ err: error, fact: name }, 'a fact of the first look failed; the page asks its own route')
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, readSome))
  if (shut) throw (shut as { readonly error: unknown }).error
  return Object.fromEntries(answers) as FirstLook
}
