import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { createParty } from '../../parties/_shared/api'
import { supplierByName } from './supplier-by-name'

vi.mock('../../parties/_shared/api', () => ({ createParty: vi.fn() }))
const made = vi.mocked(createParty)
const taken = (code: string) => new ApiError('conflict', 409, 'conflict', `The party code ${code} is taken.`)
const at = { language: 'it', country: 'IT' } as const

describe('a supplier from its name alone', () => {
  it('its code is taken: the same with a number; the name stays as it was typed', async () => {
    made.mockReset()
    made.mockImplementation(async (_api, body) => {
      if (body.code === 'CONCERIA-ESEMPIO') throw taken(body.code)
      return { id: 'p-1', tradeName: null, ...body } as never
    })
    expect(await supplierByName({} as never, ' Conceria Esempio SpA ', at)).toMatchObject({ id: 'p-1', code: 'CONCERIA-ESEMPIO-2', legalName: 'Conceria Esempio SpA', status: 'PROSPECT' })
    expect(made.mock.calls.map(([, body]) => [body.code, body.roles])).toEqual([['CONCERIA-ESEMPIO', ['SUPPLIER']], ['CONCERIA-ESEMPIO-2', ['SUPPLIER']]])
  })
  it('another no is no reason to try again', async () => {
    made.mockReset()
    made.mockRejectedValue(new ApiError('conflict', 409, 'conflict', 'Another party holds this VAT number.'))
    await expect(supplierByName({} as never, 'Conceria Esempio', at)).rejects.toThrow()
    expect(made).toHaveBeenCalledTimes(1)
  })
})
