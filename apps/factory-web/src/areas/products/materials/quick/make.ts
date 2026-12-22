import type { ApiClient } from '../../../../lib/api/client'
import { writeProblem } from '../../library/model'
import { createMaterial, type MaterialView } from '../api'
import { bodyOfThing, type NewThing } from './model'

const TURNS = 20

/** Makes the material; its code is taken (also by one that is archived): the same code with a number. */
export async function makeThing(api: ApiClient, thing: NewThing, companyId: string | null): Promise<MaterialView> {
  for (let turn = 1; ; turn += 1) {
    const body = bodyOfThing(thing, companyId, turn)
    if (!body) throw new Error('A material needs its name, its kind and its unit.')
    try {
      return await createMaterial(api, body)
    } catch (error) {
      if (turn >= TURNS || writeProblem(error).key !== 'problem.write.codeTaken') throw error
    }
  }
}
