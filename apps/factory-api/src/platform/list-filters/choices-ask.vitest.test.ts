import { describe, expect, it } from 'vitest'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { LIST_KEY } from '@nexus/factory-domain/views/state'
import { filterSources } from './sources'
import { askOnlyClient } from './testing/ask-only'

/** N33 — every choice of every bar is a question the database knows: a wrong relation name is a red test here, not a 500 on the page. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const { client } = askOnlyClient()

describe('N33 — the choices of every bar', () => {
  it('a question the schema does not know is refused (the test client checks)', async () => {
    await expect(client.employee.findMany({ where: { noSuchField: 1 } as never })).rejects.toThrow(/noSuchField/)
    await expect(client.employee.count()).resolves.toBe(0)
  })

  it('the route takes the name of every list (a capital letter is a 400 on the page)', () => {
    expect(filterSources().map((source) => source.spec.list).filter((list) => !LIST_KEY.test(list))).toEqual([])
  })

  for (const source of filterSources()) {
    it(`${source.spec.list}: ${Object.keys(source.choices).join(', ') || 'none read'}`, async () => {
      // Every row of the factory, then a person limited to one company, site and customer: both walls are asked (a list of every customer refuses the second).
      for (const reach of ['all', [ID]] as const) {
        const actor = { audience: 'office', tenantId: ID, actorId: ID, grants: [{ permissions: source.permissions, companies: reach, sites: reach, parties: reach }] } as unknown as Actor
        for (const [field, read] of Object.entries(source.choices)) {
          const answer = await read({ db: client, actor }, { q: 'a', picked: [ID], take: 5 }).catch((error: unknown) => {
            if (reach !== 'all' && error instanceof ForbiddenError) return null
            throw new Error(`${source.spec.list} ${field}: ${String(error)}`, { cause: error })
          })
          if (answer) expect(Array.isArray(answer.choices), field).toBe(true)
        }
      }
    })
  }
})
