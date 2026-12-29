import { describe, expect, it, vi } from 'vitest'
import { OverrideNeededError } from '@nexus/factory-domain/core/overrides'
import { OWN_DESIGN_COMPLETED } from '@nexus/factory-domain/sales/other-products/own-design'
import type { CommandTools } from '../../../core/command'
import { completeDesignsInCommand, withDesignChecks, type DesignRow } from './own-design'

// s2-lines-tabs (the lead's decision of 2026-12-17): the customer's own draft design completed by the Confirm, by a person without the right
// to manage products. Made-up rows in a small store of their own, no database: what is added, what never is, and that it is made once.
const COMPANY = '0199aaaa-0000-7000-8000-000000000001'
const CUSTOMER = '0199aaaa-0000-7000-8000-000000000002'
const DESIGN = '0199aaaa-0000-7000-8000-000000000010'
const COLOUR = '0199aaaa-0000-7000-8000-000000000020'

interface Design { id: string; code: string; companyId: string | null; brandPartyId: string | null; status: string; sizes: string[]; baseSize: string | null; sizeScaleId: string }
interface Sku { id: string; styleId: string; colourwayId: string; size: string; sku: string; status: string }
function world(over: Partial<Design> = {}, colours: string[] = []) {
  const design: Design = { id: DESIGN, code: 'VIO-482913', companyId: COMPANY, brandPartyId: CUSTOMER, status: 'DRAFT', sizes: [], baseSize: null, sizeScaleId: 'scale', ...over }
  const colourways = colours.map((name, index) => ({ id: index === 0 ? COLOUR : `${COLOUR.slice(0, -1)}${index}`, styleId: DESIGN, code: `C${index}`, name, status: 'ACTIVE', brandPartyId: null as string | null }))
  const skus: Sku[] = []
  const matches = (where: Record<string, any>) =>
    where.id.in.includes(design.id) && (where.brandPartyId === undefined || where.brandPartyId === design.brandPartyId) && (where.status === undefined || where.status === design.status) && (where.OR === undefined || where.OR.some((one: Record<string, unknown>) => one.companyId === design.companyId))
  const db = {
    style: {
      findMany: async ({ where }: { where: Record<string, any> }) => (matches(where) ? [design] : []),
      findUniqueOrThrow: async () => design,
      update: vi.fn(async ({ data }: { data: { sizes: string[] } }) => Object.assign(design, { sizes: data.sizes })),
    },
    colourway: {
      findMany: async ({ where }: { where: Record<string, any> }) => colourways.filter((row) => where.id === undefined || where.id.in.includes(row.id)),
      create: vi.fn(async ({ data }: { data: (typeof colourways)[number] }) => void colourways.push({ ...data, status: 'ACTIVE' })),
    },
    size: { findMany: async () => ['48', '50', '52', '54', '56'].map((code) => ({ scaleId: 'scale', code })) },
    variant: {
      findMany: async ({ where }: { where: Record<string, any> }) => skus.filter((row) => (where.sku ? where.sku.in.includes(row.sku) : where.colourwayId ? where.colourwayId.in.includes(row.colourwayId) : true)),
      createMany: vi.fn(async ({ data }: { data: Sku[] }) => void skus.push(...data.map((row) => ({ ...row, status: 'ACTIVE' })))),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => [{ status: design.status, code: design.code, companyId: design.companyId }]),
  }
  const audit = vi.fn()
  // Sales: they confirm orders and may not manage products.
  const context = { audience: 'office', tenantId: 'tenant', actorId: 'person', requestId: 'request', grants: [{ permissions: ['orders.manage'], companies: 'all', sites: 'all', parties: 'all' }] }
  const tools = { tx: db, now: new Date('2026-12-17T10:00:00Z'), context, audit, emit: vi.fn(), overridden: vi.fn() } as unknown as CommandTools
  return { design, colourways, skus, db, audit, tools }
}
const row = (over: Partial<DesignRow> = {}): DesignRow => ({ styleId: DESIGN, colourwayId: null, colourText: null, sizes: ['50'], ...over })
const from = { recordType: 'PortalOrderRequest' as const, recordId: 'draft' }
const complete = (at: ReturnType<typeof world>, rows: DesignRow[], locale: 'it' | 'en' = 'en') => completeDesignsInCommand(at.tools, { companyId: COMPANY, partyId: CUSTOMER, from }, rows, locale)
const cells = (at: ReturnType<typeof world>) => at.skus.map((sku) => `${at.colourways.find((colour) => colour.id === sku.colourwayId)!.name} ${sku.size}`).sort()

describe('the customer’s own draft design at Confirm', () => {
  it('two rows of one design make its colour and its sizes once, in the scale’s order; it stays a draft; one audit row says what and from where', async () => {
    const at = world()
    const done = await complete(at, [row({ colourText: 'Petrol blue', sizes: ['54 long'] }), row({ colourText: 'petrol blue', sizes: ['50'] })])
    expect(at.colourways.map((colour) => colour.name)).toEqual(['Petrol blue'])
    expect([...done.colours]).toEqual([[0, at.colourways[0]!.id], [1, at.colourways[0]!.id]])
    expect(at.design).toMatchObject({ sizes: ['50', '54'], status: 'DRAFT' })
    expect(cells(at)).toEqual(['Petrol blue 50', 'Petrol blue 54'])
    expect(done.checks).toEqual([{ code: OWN_DESIGN_COMPLETED, overridable: true, words: 'Going on adds to VIO-482913, this customer’s own draft design: colour “Petrol blue” and sizes 50, 54. It stays a draft.', said: { en: expect.stringMatching(/^Going on adds to VIO-482913, /), it: expect.stringMatching(/^Andando avanti si aggiunge a VIO-482913, .*colore “Petrol blue” e taglie 50, 54\. Resta una bozza\.$/) } }])
    const rows = at.audit.mock.calls.map(([entry]) => entry).filter((entry) => entry.after?.raisedFrom === 'CONFIRM')
    expect(rows).toEqual([{ recordType: 'Style', recordId: DESIGN, companyId: COMPANY, before: { sizes: [] }, after: { raisedFrom: 'CONFIRM', partyId: CUSTOMER, from, sizes: ['50', '54'], coloursAdded: ['Petrol blue'] } }])
  })

  it('a row that says no colour: "As asked", in Italian for an Italian customer', async () => {
    const at = world()
    await complete(at, [row()], 'it')
    expect(at.colourways.map((colour) => colour.name)).toEqual(['Come richiesto'])
  })

  it('only what is missing: a design with colours gets none (the person picks), one with sizes gets none', async () => {
    const coloured = world({}, ['Black'])
    const done = await complete(coloured, [row(), row({ colourwayId: COLOUR, sizes: ['52'] })])
    expect(coloured.colourways).toHaveLength(1)
    expect(done.colours.size).toBe(0)
    expect(coloured.design.sizes).toEqual(['50', '52'])
    expect(cells(coloured)).toEqual(['Black 50', 'Black 52'])
    const sized = world({ sizes: ['48', '50'] })
    expect((await complete(sized, [row({ sizes: ['56'] })])).checks[0]!.words).toContain('design: colour “As asked”. It stays')
    expect(sized.db.style.update).not.toHaveBeenCalled()
    expect(cells(sized)).toEqual(['As asked 48', 'As asked 50'])
    const whole = world({ sizes: ['48'] }, ['Black'])
    expect(await complete(whole, [row({ colourwayId: COLOUR })])).toEqual({ colours: new Map(), checks: [] })
    expect(whole.db.$executeRaw).not.toHaveBeenCalled()
  })

  it('never another design: another customer’s, one of our range, one no longer a draft, another company’s', async () => {
    for (const over of [{ brandPartyId: '0199aaaa-0000-7000-8000-000000000003' }, { brandPartyId: null }, { status: 'ACTIVE' }, { status: 'ARCHIVED' }, { companyId: '0199aaaa-0000-7000-8000-000000000004' }]) {
      const at = world(over)
      expect(await complete(at, [row({ colourText: 'Red' })])).toEqual({ colours: new Map(), checks: [] })
      expect([at.colourways, at.skus, at.audit.mock.calls]).toEqual([[], [], []])
    }
    expect((await complete(world({ companyId: null }), [row()])).checks).toHaveLength(1)
  })
})

describe('one 409 for one press on the Confirm of new lines', () => {
  const { tools } = world()
  const checks = [{ code: OWN_DESIGN_COMPLETED, words: 'Made-up: adds a colour.', overridable: true }]
  const codes = async (work: Promise<unknown>): Promise<string[]> => work.then(() => [], (error: unknown) => (error instanceof OverrideNeededError ? (error.issues ?? []).map((issue) => issue.path) : Promise.reject(error)))

  it('asks what is added first, with the order’s own warnings; alone when the order has none', async () => {
    const price = () => Promise.reject(new OverrideNeededError([{ code: 'PRICE_TO_FOLLOW', words: 'Made-up: no price.', overridable: true }, { code: 'STYLE_ARCHIVED', words: 'Made-up: archived.', overridable: false }]))
    expect(await codes(withDesignChecks(tools, checks, undefined, price))).toEqual([`override/${OWN_DESIGN_COMPLETED}`, 'override/PRICE_TO_FOLLOW', 'check/STYLE_ARCHIVED'])
    expect(await codes(withDesignChecks(tools, checks, undefined, async () => 'made'))).toEqual([`override/${OWN_DESIGN_COMPLETED}`])
    await expect(withDesignChecks(tools, checks, undefined, () => Promise.reject(new Error('Made-up: another refusal.')))).rejects.toThrow('another refusal')
  })

  it('goes on with the reason in the audit; nothing added: nothing asked', async () => {
    const override = { reason: 'Made-up: agreed on the phone', codes: [OWN_DESIGN_COMPLETED] }
    expect(await withDesignChecks(tools, checks, override, async () => 'made')).toBe('made')
    expect(tools.overridden).toHaveBeenCalledWith({ codes: [OWN_DESIGN_COMPLETED], reason: override.reason })
    expect(await withDesignChecks(tools, [], undefined, async () => 'made')).toBe('made')
  })
})
