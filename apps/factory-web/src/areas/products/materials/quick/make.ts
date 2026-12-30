import { z } from 'zod'
import { TANNAGES } from '@nexus/factory-domain/product/materials/rules'
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import type { ApiClient } from '../../../../lib/api/client'
import { writeProblem } from '../../library/model'
import { createMaterial, type MaterialView } from '../api'
import { bodyOfThing, type NewThing } from './model'

const TURNS = 20

/** Makes the material, in these colours (a product's own); its code is taken (also by one that is archived): the same code with a number. */
export async function makeThing(api: ApiClient, thing: NewThing, companyId: string | null, colours: readonly { readonly code: string; readonly name: string }[] = []): Promise<MaterialView> {
  for (let turn = 1; ; turn += 1) {
    const body = bodyOfThing(thing, companyId, turn)
    if (!body) throw new Error('A material needs its name, its kind and its unit.')
    try {
      return await createMaterial(api, colours.length > 0 ? { ...body, colours: [...colours] } : body)
    } catch (error) {
      if (turn >= TURNS || writeProblem(error).key !== 'problem.write.codeTaken') throw error
    }
  }
}

const facts = z.object({ animals: z.array(z.string()), tannages: z.array(z.enum(TANNAGES)), grades: z.array(z.string()), thicknesses: z.array(z.object({ min: z.string(), max: z.string() })) })
/** What the library's leathers are, the last used first: the picks of a new one. */
export const readLeatherFacts = (api: ApiClient, companyId: string | null): Promise<LeatherFacts> => api.get('/product/leather-facts', { query: { companyId: companyId ?? undefined }, schema: facts })
