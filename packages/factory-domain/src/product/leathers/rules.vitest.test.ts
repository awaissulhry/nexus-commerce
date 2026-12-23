import { describe, expect, it } from 'vitest'
import { MONEY_FIELDS } from '../../money/marked'
import { leatherCostRow, leatherRow, leathersView } from './contracts'
import {
  cutInstead,
  freeValueCode,
  isLeatherGroupCode,
  itemsOfValues,
  LEATHER_REFUSAL_WORDS,
  LEATHER_REFUSALS,
  leatherCostOf,
  leatherGroupCode,
  leatherGroupNames,
  leatherOrder,
  leathersPlan,
  leathersRefusal,
  replacePlan,
  type LeatherItemFacts,
  type LeathersCheck,
} from './rules'

/**
 * owr-s4-5a step 1 (C9): the leathers of a product, pure — every refusal in words, one value per leather, a leather taken out
 * archived (never deleted) and put back as the SAME value, the BOM_REPLACE effects (none on the main leather), and the costs per
 * leather (the main one = the cost sheet's; another = + its own cost; the standard worked out from the ONE kept total). Made-up ids.
 */

const COW = '00000000-0000-4000-8000-000000000001'
const KANGAROO = '00000000-0000-4000-8000-000000000002'
const GOAT = '00000000-0000-4000-8000-000000000003'
const LINING = '00000000-0000-4000-8000-000000000004'
const COMPANY_A = '00000000-0000-4000-8000-0000000000a1'
const COMPANY_B = '00000000-0000-4000-8000-0000000000b1'

const leather = (id: string, code: string, extra: Partial<LeatherItemFacts> = {}): LeatherItemFacts => ({ id, code, kind: 'LEATHER', status: 'ACTIVE', approval: 'APPROVED', companyId: null, ...extra })
const ITEMS = new Map<string, LeatherItemFacts>([
  [COW, leather(COW, 'T-COW-12')],
  [KANGAROO, leather(KANGAROO, 'T-KAN-10')],
  [GOAT, leather(GOAT, 'T-GOAT-09', { status: 'ARCHIVED' })],
  [LINING, { id: LINING, code: 'T-LIN-200', kind: 'LINING', status: 'ACTIVE', approval: 'APPROVED', companyId: null }],
])
const check = (extra: Partial<LeathersCheck> = {}): LeathersCheck => ({ itemIds: [COW, KANGAROO], revisionStatus: 'DRAFT', mainItemId: COW, items: ITEMS, companyId: COMPANY_A, shared: false, ...extra })

describe('the refusals, in words (en + it)', () => {
  it('every refusal has its words in both languages', () => {
    for (const code of LEATHER_REFUSALS) {
      expect(LEATHER_REFUSAL_WORDS[code].en.length).toBeGreaterThan(10)
      expect(LEATHER_REFUSAL_WORDS[code].it.length).toBeGreaterThan(10)
    }
  })

  it('two leathers on a draft with a main line: no refusal', () => {
    expect(leathersRefusal(check())).toBeNull()
  })

  it('TWICE: a leather named twice', () => {
    expect(leathersRefusal(check({ itemIds: [COW, KANGAROO, COW] }))).toMatchObject({ code: 'TWICE', itemId: COW })
  })

  it('SHARED_GROUP: the leathers come from a group other products offer too', () => {
    expect(leathersRefusal(check({ shared: true }))?.code).toBe('SHARED_GROUP')
  })

  it('NOT_DRAFT: the newest revision is released (also without a main line)', () => {
    expect(leathersRefusal(check({ revisionStatus: 'RELEASED' }))?.code).toBe('NOT_DRAFT')
    expect(leathersRefusal(check({ revisionStatus: 'RELEASED', mainItemId: null }))?.code).toBe('NOT_DRAFT')
  })

  it('NO_MAIN_LINE: no main line, or no revision yet', () => {
    expect(leathersRefusal(check({ mainItemId: null }))?.code).toBe('NO_MAIN_LINE')
    expect(leathersRefusal(check({ revisionStatus: null, mainItemId: null }))?.code).toBe('NO_MAIN_LINE')
  })

  it('NOT_LEATHER: another kind, archived, blocked, another company, unknown — each said with its code', () => {
    expect(leathersRefusal(check({ itemIds: [COW, LINING] }))).toMatchObject({ code: 'NOT_LEATHER', itemId: LINING, words: { en: 'T-LIN-200 is not a leather: pick a material of kind leather.' } })
    expect(leathersRefusal(check({ itemIds: [COW, GOAT] }))).toMatchObject({ code: 'NOT_LEATHER', itemId: GOAT, words: { en: 'T-GOAT-09 is archived: reactivate it first.' } })
    const blocked = new Map(ITEMS).set(KANGAROO, leather(KANGAROO, 'T-KAN-10', { approval: 'BLOCKED' }))
    expect(leathersRefusal(check({ items: blocked }))?.words.en).toBe('T-KAN-10 is blocked: no option puts it in.')
    const other = new Map(ITEMS).set(KANGAROO, leather(KANGAROO, 'T-KAN-10', { companyId: COMPANY_B }))
    expect(leathersRefusal(check({ items: other }))?.words.en).toBe('T-KAN-10 belongs to another company.')
    // A product of every company takes only leathers of every company (the database's rule for its tenant-wide group).
    const ownCompany = new Map(ITEMS).set(KANGAROO, leather(KANGAROO, 'T-KAN-10', { companyId: COMPANY_A }))
    expect(leathersRefusal(check({ items: ownCompany }))).toBeNull()
    expect(leathersRefusal(check({ items: ownCompany, companyId: null }))?.code).toBe('NOT_LEATHER')
    expect(leathersRefusal(check({ itemIds: [COW, '00000000-0000-4000-8000-0000000000ff'] }))?.code).toBe('NOT_LEATHER')
  })

  it("MAIN_TAKEN_OUT: the main line's leather is not in the list", () => {
    expect(leathersRefusal(check({ itemIds: [KANGAROO] }))).toMatchObject({ code: 'MAIN_TAKEN_OUT', itemId: COW })
  })

  it('the order: TWICE before NOT_DRAFT before NOT_LEATHER before MAIN_TAKEN_OUT', () => {
    expect(leathersRefusal(check({ itemIds: [LINING, LINING], revisionStatus: 'RELEASED' }))?.code).toBe('TWICE')
    expect(leathersRefusal(check({ itemIds: [LINING], revisionStatus: 'RELEASED' }))?.code).toBe('NOT_DRAFT')
    expect(leathersRefusal(check({ itemIds: [LINING] }))?.code).toBe('NOT_LEATHER')
  })
})

describe('the group: one per product', () => {
  it('LEATHER-<code>, else the first free suffix; "<code> leathers" in both languages', () => {
    expect(leatherGroupCode('T-JKT-01', new Set())).toBe('LEATHER-T-JKT-01')
    expect(leatherGroupCode('T-JKT-01', new Set(['LEATHER-T-JKT-01', 'LEATHER-T-JKT-01-2']))).toBe('LEATHER-T-JKT-01-3')
    expect(isLeatherGroupCode('LEATHER-T-JKT-01')).toBe(true)
    expect(isLeatherGroupCode('SEED-OG-LEATHER')).toBe(false)
    expect(leatherGroupNames('T-JKT-01')).toEqual({ name: 'T-JKT-01 leathers', nameI18n: { it: 'Pelli T-JKT-01', en: 'T-JKT-01 leathers' } })
    expect(freeValueCode('T-COW-12', new Set(['T-COW-12']))).toBe('T-COW-12-2')
  })
})

describe('which material a value stands for', () => {
  it('its effect; the default (main) value: the material the effects replace; else the code; else none', () => {
    const values = [
      { id: 'v-cow', code: 'T-COW-12', status: 'ACTIVE' as const },
      { id: 'v-kan', code: 'T-KAN-10', status: 'ACTIVE' as const },
      { id: 'v-old', code: 'T-OLD-01', status: 'ARCHIVED' as const },
      { id: 'v-nameless', code: 'COW', status: 'ACTIVE' as const },
    ]
    const effects = [{ id: 'e-kan', valueId: 'v-kan', itemId: KANGAROO, targetItemId: COW }]
    const items = itemsOfValues(values, effects, 'v-cow', new Map([['T-OLD-01', GOAT]]))
    expect(items.get('v-kan')).toBe(KANGAROO)
    expect(items.get('v-cow')).toBe(COW)
    expect(items.get('v-old')).toBe(GOAT)
    expect(items.get('v-nameless')).toBeNull()
    // An archived leather's older effect does not decide the main value's material while an active one says it.
    const older = [{ id: 'e-old', valueId: 'v-old', itemId: GOAT, targetItemId: LINING }, ...effects]
    expect(itemsOfValues(values, older, 'v-cow', new Map()).get('v-cow')).toBe(COW)
    // A single leather (no effect at all): the code finds it.
    expect(itemsOfValues([values[0]!], [], 'v-cow', new Map([['T-COW-12', COW]])).get('v-cow')).toBe(COW)
  })
})

describe('the plan: one value per leather, archived not deleted', () => {
  const wanted = [
    { id: COW, code: 'T-COW-12' },
    { id: KANGAROO, code: 'T-KAN-10' },
  ]

  it('two leathers on a new group: two new values, the main one marked', () => {
    const plan = leathersPlan({ values: [], wanted, mainItemId: COW })
    expect(plan.leathers).toEqual([
      { itemId: COW, valueId: null, action: 'CREATE', code: 'T-COW-12', main: true },
      { itemId: KANGAROO, valueId: null, action: 'CREATE', code: 'T-KAN-10', main: false },
    ])
    expect(plan.archive).toEqual([])
  })

  it('a leather taken out is archived (the plan never deletes); put back, the SAME value is restored', () => {
    const values = [
      { id: 'v-cow', code: 'T-COW-12', status: 'ACTIVE' as const, itemId: COW },
      { id: 'v-kan', code: 'T-KAN-10', status: 'ACTIVE' as const, itemId: KANGAROO },
    ]
    const out = leathersPlan({ values, wanted: [wanted[0]!], mainItemId: COW })
    expect(out.leathers).toEqual([{ itemId: COW, valueId: 'v-cow', action: 'KEEP', code: null, main: true }])
    expect(out.archive).toEqual(['v-kan'])
    expect(Object.keys(out)).toEqual(['leathers', 'archive'])
    const back = leathersPlan({ values: [values[0]!, { ...values[1]!, status: 'ARCHIVED' as const }], wanted, mainItemId: COW })
    expect(back.leathers[1]).toEqual({ itemId: KANGAROO, valueId: 'v-kan', action: 'RESTORE', code: null, main: false })
    expect(back.archive).toEqual([])
  })

  it('a value that stands for no material is archived; a new value never takes a code in use', () => {
    const values = [{ id: 'v-x', code: 'T-KAN-10', status: 'ACTIVE' as const, itemId: null }]
    const plan = leathersPlan({ values, wanted, mainItemId: COW })
    expect(plan.leathers[1]).toMatchObject({ action: 'CREATE', code: 'T-KAN-10-2' })
    expect(plan.archive).toEqual(['v-x'])
  })
})

describe('the BOM_REPLACE effects', () => {
  it('none on the main leather; one on each other leather (main material → that leather); a wrong one is set again', () => {
    const plan = replacePlan({
      leathers: [
        { valueId: 'v-cow', itemId: COW, main: true },
        { valueId: 'v-kan', itemId: KANGAROO, main: false },
        { valueId: 'v-goat', itemId: GOAT, main: false },
      ],
      effects: [
        { id: 'e-cow', valueId: 'v-cow', itemId: KANGAROO, targetItemId: GOAT },
        { id: 'e-kan', valueId: 'v-kan', itemId: KANGAROO, targetItemId: GOAT },
        { id: 'e-kan-2', valueId: 'v-kan', itemId: KANGAROO, targetItemId: COW },
      ],
      mainItemId: COW,
    })
    expect(plan.create).toEqual([{ valueId: 'v-goat', itemId: GOAT }])
    expect(plan.retarget).toEqual([{ effectId: 'e-kan', valueId: 'v-kan', itemId: KANGAROO }])
    expect(plan.remove).toEqual([
      { effectId: 'e-cow', valueId: 'v-cow' },
      { effectId: 'e-kan-2', valueId: 'v-kan' },
    ])
  })

  it('effects already right: nothing to do', () => {
    const plan = replacePlan({ leathers: [{ valueId: 'v-kan', itemId: KANGAROO, main: false }], effects: [{ id: 'e', valueId: 'v-kan', itemId: KANGAROO, targetItemId: COW }], mainItemId: COW })
    expect(plan).toEqual({ create: [], retarget: [], remove: [] })
  })
})

describe('the order of the read', () => {
  it('the main leather first, then the group order', () => {
    const rows = leatherOrder([
      { code: 'B', seq: 10, main: false },
      { code: 'A', seq: 30, main: true },
      { code: 'C', seq: 20, main: false },
    ])
    expect(rows.map((row) => row.code)).toEqual(['A', 'B', 'C'])
  })
})

describe('the costs per leather (Decimal, at most six places)', () => {
  it('the main leather: the cost now and the kept standard as they are (KEPT, not worked out)', () => {
    expect(leatherCostOf({ main: true, costNow: '185.600000', own: '0.000000', kept: '180.000000' })).toEqual({ costNow: '185.600000', standard: '180.000000', from: 'KEPT', workedOut: false })
    expect(leatherCostOf({ main: true, costNow: '185.600000', own: '0.000000', kept: null })).toEqual({ costNow: '185.600000', standard: null, from: null, workedOut: false })
  })

  it('another leather: + its own cost; the standard = the kept total + its own cost, worked out', () => {
    expect(leatherCostOf({ main: false, costNow: '185.600000', own: '64.123457', kept: '180.000000' })).toEqual({ costNow: '249.723457', standard: '244.123457', from: 'KEPT', workedOut: true })
    // Decimal: 0.1 + 0.2 is exactly 0.3 (never a float); six places at most, as plain text.
    expect(leatherCostOf({ main: false, costNow: '0.1', own: '0.2', kept: '0.1' })).toMatchObject({ costNow: '0.3', standard: '0.3' })
    expect(leatherCostOf({ main: false, costNow: '1', own: '0.0000004', kept: null }).costNow).toBe('1')
  })

  it('owr-s4-5 step 2: none kept, the rough standard of its kind stands in (ROUGH), for another leather + its own cost', () => {
    expect(leatherCostOf({ main: true, costNow: '185.6', own: '0', kept: '185', from: 'ROUGH' })).toEqual({ costNow: '185.6', standard: '185', from: 'ROUGH', workedOut: false })
    expect(leatherCostOf({ main: false, costNow: '185.6', own: '12.5', kept: '185', from: 'ROUGH' })).toEqual({ costNow: '198.1', standard: '197.5', from: 'ROUGH', workedOut: true })
    expect(leatherCostOf({ main: true, costNow: '185.6', own: '0', kept: null, from: 'ROUGH' }).from).toBeNull()
  })

  it('an own cost not known: no figure (never a 0)', () => {
    expect(leatherCostOf({ main: false, costNow: '185.600000', own: null, kept: '180.000000' })).toEqual({ costNow: null, standard: null, from: null, workedOut: false })
    expect(leatherCostOf({ main: false, costNow: null, own: '10', kept: null })).toEqual({ costNow: null, standard: null, from: null, workedOut: false })
  })
})

describe('a leather a customer can pick though the list does not follow the pick', () => {
  const line = (itemId: string, name: string, extra: { leather?: boolean; optionValueId?: string } = {}) => ({ itemId, name, leather: extra.leather ?? true, optionValueId: extra.optionValueId ?? null })
  const list = [line(KANGAROO, 'Kangaroo 1.0 mm'), line(LINING, 'Mesh lining', { leather: false })]
  const cow = { valueId: 'v-cow', itemId: COW, name: 'Cowhide', isDefault: false }

  it('names what is cut instead; a list with no leather names none', () => {
    expect(cutInstead(cow, list, [])).toEqual(['Kangaroo 1.0 mm'])
    expect(cutInstead(cow, [line(LINING, 'Mesh lining', { leather: false })], [])).toEqual([])
    // Another value's effect, or one that takes the place of a material this list does not have, changes nothing for this one.
    expect(cutInstead(cow, list, [{ valueId: 'v-goat', targetItemId: KANGAROO, adds: false }, { valueId: 'v-cow', targetItemId: GOAT, adds: false }])).toEqual(['Kangaroo 1.0 mm'])
  })

  it('says nothing where the pick changes the list: in it, in the place of one of it, added, or a line of its own', () => {
    expect(cutInstead({ ...cow, itemId: KANGAROO }, list, [])).toBeNull()
    expect(cutInstead(cow, list, [{ valueId: 'v-cow', targetItemId: KANGAROO, adds: false }])).toBeNull()
    expect(cutInstead(cow, list, [{ valueId: 'v-cow', targetItemId: null, adds: true }])).toBeNull()
    expect(cutInstead(cow, [...list, line(GOAT, 'Goat', { optionValueId: 'v-cow' })], [])).toBeNull()
  })

  it('a value of the library that names no material is known by its name, or is the one the product is made in anyway; no list yet: its page says that', () => {
    expect(cutInstead({ valueId: 'v-kan', itemId: null, name: 'Kangaroo', isDefault: false }, list, [])).toBeNull()
    expect(cutInstead({ valueId: 'v-any', itemId: null, name: 'Standard', isDefault: true }, list, [])).toBeNull()
    // A hoodie is offered in cotton, and its list has it.
    expect(cutInstead({ valueId: 'v-cotton', itemId: null, name: 'Cotton', isDefault: false }, [line(LINING, 'Cotton fleece 300 g', { leather: false })], [])).toBeNull()
    expect(cutInstead({ valueId: 'v-cow', itemId: null, name: 'Cowhide', isDefault: false }, list, [])).toEqual(['Kangaroo 1.0 mm'])
    expect(cutInstead(cow, [], [])).toBeNull()
  })
})

describe('the walls', () => {
  it('the leathers read carries names only: no money field (the designer and portal-facing screens read it)', () => {
    const marked = (shape: Record<string, unknown>) => Object.values(shape).filter((field) => MONEY_FIELDS.has(field as never))
    expect(marked(leatherRow.shape)).toEqual([])
    expect(marked(leathersView.shape)).toEqual([])
    expect(Object.keys(leatherRow.shape).join(' ')).not.toMatch(/cost|price|margin|amount|total|delta/i)
  })

  it('the costs read marks every figure money.cost', () => {
    expect(MONEY_FIELDS.get(leatherCostRow.shape.costNow as never)).toEqual({ grain: 'cost' })
    expect(MONEY_FIELDS.get(leatherCostRow.shape.standard as never)).toEqual({ grain: 'cost' })
  })
})
