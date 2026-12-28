/** What a refused change says to who may not see what the ads cost: which limit it is and no amount, and what is no money whole. Values are made up. */
import type { FastifyRequest } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import { limitsForReader, limitsWithoutAmounts } from './limits-for-reader.js'

const asks = (limit: string, reason: string, said: string) => ({ ok: false, error: said, needsConfirmation: { limits: [{ limit, reason }] } })
const CPC = asks('cpc_ceiling', 'a bid of 150¢ is above your CPC ceiling of 100¢', 'This goes past your CPC ceiling: a bid of 150¢ is above your CPC ceiling of 100¢. It is your own limit, so you can send it anyway.')
const WHY = '"B0MADEUP01" is the ASIN of LAMP-1, which your ads strategy protects in IT (your list); a negative stops your ads showing on its page'
const PRODUCT = asks('product_protected', WHY, `This goes past a product your ads strategy protects: ${WHY}. It is your own limit, so you can send it anyway.`)

describe('a refusal for who may not see what the ads cost', () => {
  it('names the limit, without an amount', () => {
    expect(limitsWithoutAmounts(CPC)).toEqual(asks('cpc_ceiling', 'It is past your CPC ceiling', 'This goes past your CPC ceiling. It is your own limit, so you can send it anyway.'))
    expect(limitsWithoutAmounts({ ok: false, error: 'would leave "Lamps" with min 20¢ > max 10¢' })).toEqual({ ok: false, error: 'would leave "Lamps" with min … > max …' })
  })
  it('which product is protected is no money: it is said whole, alone and beside a limit that is hidden', () => {
    expect(limitsWithoutAmounts(PRODUCT)).toEqual(PRODUCT)
    const both = limitsWithoutAmounts({ ...PRODUCT, error: 'both', needsConfirmation: { limits: [...PRODUCT.needsConfirmation.limits, ...CPC.needsConfirmation.limits] } })
    expect(both).toEqual({ ok: false, error: 'This goes past a product your ads strategy protects and your CPC ceiling. It is your own limit, so you can send it anyway.', needsConfirmation: { limits: [{ limit: 'product_protected', reason: WHY }, { limit: 'cpc_ceiling', reason: 'It is past your CPC ceiling' }] } })
  })
  it('the lowest budget of Amazon is the same for everybody; a number of ours beside it is not', () => {
    const floor = { ok: false, error: "minBudgetCents must be ≥ 100 cents (Amazon's own floor is €1) or null" }
    expect(limitsWithoutAmounts(floor)).toEqual(floor)
    expect(limitsWithoutAmounts({ error: "€7.13 is wrong: minBudgetCents must be ≥ 100 cents (Amazon's own floor is €1) or null" })).toEqual({ error: "… is wrong: minBudgetCents must be ≥ … (Amazon's own floor is …) or null" })
  })
})

describe('who gets it', () => {
  afterEach(() => { vi.unstubAllEnvs() })
  const get = (method: string, rights: { isOwner: boolean; permissions: Set<string> } | undefined) => limitsForReader({ method, __rbacResolved: rights } as unknown as FastifyRequest, {} as never, CPC)
  it('a person with the right reads the amounts; a person without it, and a request without a person, does not', async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    expect(await get('PATCH', { isOwner: true, permissions: new Set() })).toBe(CPC)
    expect(await get('PATCH', { isOwner: false, permissions: new Set([FIELDS.financialsAdspendView]) })).toBe(CPC)
    for (const nobody of [{ isOwner: false, permissions: new Set<string>() }, undefined]) expect(JSON.stringify(await get('PATCH', nobody))).not.toMatch(/\d/)
  })
})
