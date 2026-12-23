import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { readDepartments, resetDepartments, wantDepartments } from '../lib/department/use-departments'
import { workingPersonOf } from './frame/phone-head'

// owr-s5-f3 — the FLOOR finish plan's rows of the live walk look18 (design/finish-audit-2026-12-03/FLOOR-plan-S5.md). The web tests run
// in node (no DOM): a hook's effect is pinned as source, its rules are run for real.

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
type Api = Parameters<typeof readDepartments>[0]

const answer = { departments: [{ id: 'dept-3', number: 3, name: 'Patch & print', shortName: 'Patch & print', tone: 'pink', icon: 'layers', nameI18n: {}, seq: 3, floorReady: true, status: 'ACTIVE' }] }

afterEach(() => resetDepartments())

describe('row 11 (look18 N1) — after a first sign-in with a temporary PIN, the department window lists the departments', () => {
  it('the working person: none while the PIN must change (the session has no grants), the worker once it is changed', () => {
    expect(workingPersonOf(null)).toBeNull()
    expect(workingPersonOf(undefined)).toBeNull()
    expect(workingPersonOf({ worker: { id: 'w-petra' }, pinMustChange: true })).toBeNull()
    expect(workingPersonOf({ worker: { id: 'w-petra' }, pinMustChange: false })).toBe('w-petra')
  })

  it('a read in the must-change session (403) is not kept; the change of PIN changes the key, and that read gets the departments', async () => {
    let granted = false
    let calls = 0
    const api = {
      get: async (_: string, init: { schema: { parse: (value: unknown) => unknown } }) => {
        calls += 1
        if (!granted) throw Object.assign(new Error('Not allowed.'), { status: 403 })
        return init.schema.parse(answer)
      },
    } as unknown as Api
    const keyBefore = workingPersonOf({ worker: { id: 'w-petra' }, pinMustChange: true })
    await expect(wantDepartments(api)).rejects.toThrow('Not allowed.')
    granted = true
    const keyAfter = workingPersonOf({ worker: { id: 'w-petra' }, pinMustChange: false })
    expect(keyAfter).not.toBe(keyBefore) // the hook's effect runs again (`[api, key]`, pinned in look-owr-s5-44)
    expect((await wantDepartments(api)).map((row) => row.id)).toEqual(['dept-3'])
    expect(calls).toBe(2)
  })

  it('both department windows take the working person: the phone head host (every page) and a basket home', () => {
    expect(src('./FloorApp.tsx')).toContain('<PhoneHeadHost api={api} person={workingPersonOf(me)} on={phoneOn}')
    expect(src('./basket/home/home-kit.ts')).toContain('person: workingPersonOf(me), leader')
    expect(src('./frame/phone-head.ts')).toContain('useDepartments(person ? api : null, { locale, key: person })') // gh-b-12 (pin moved)
  })
})

describe('row 12 (look18 N2) — Who has what and Give to…: a person at work on another team\'s basket is not "Free"', () => {
  it('the person carries `elsewhere` (an older API without it: not elsewhere); the basket is never named', async () => {
    const { givePeopleOf } = await import('./leader/give')
    const team = {
      team: null,
      orders: [],
      people: [
        { key: 'w-1', name: 'Stan Stitcher', holds: null, elsewhere: true },
        { key: 'w-2', name: 'Omar Operator', holds: null },
      ],
    } as unknown as Parameters<typeof givePeopleOf>[0]
    // S5 N25 (pin moved): the rows the shared part reads (lib/team-hand).
    expect(givePeopleOf(team, 'B-1', null).map(({ key, label, elsewhere, free }) => ({ key, label, elsewhere, free }))).toEqual([
      { key: 'w-1', label: 'Stan', elsewhere: true, free: false },
      { key: 'w-2', label: 'Omar', elsewhere: false, free: true },
    ])
  })

  it('both lists draw "Another team\'s basket" in the place of "Free" (en / it / ur), never a code', () => {
    // S5 N25 (pin moved): both lists draw ONE part, PersonChips (leader/view/parts.tsx).
    expect(src('./leader/view/parts.tsx')).toMatch(/person\.elsewhere \? \(\s*<ToneChip tone="slate" className="is-words">\s*\{tb\('give\.elsewhere'\)\}/)
    for (const view of ['./leader/view/LeaderHomeView.tsx', './leader/view/GiveWindowView.tsx']) expect(src(view)).toContain('<PersonChips person={person} />')
    const words = (lang: string) => JSON.parse(readFileSync(new URL(`../../messages/${lang}/floor-basket.json`, import.meta.url), 'utf8')).give.elsewhere
    expect([words('en'), words('it'), words('ur')]).toEqual(["Another team's basket", "Cesto di un'altra squadra", 'دوسری ٹیم کی ٹوکری'])
  })
})

describe('row 13 (look18 N4) — the office names a basket "B-…", as the floor and the printed card (P office.js:86, :174, ui.js:110)', () => {
  it('one rule for the floor and the office (lib/production/basket-name.ts; the floor re-exports it)', async () => {
    const shared = await import('../lib/production/basket-name')
    const floor = await import('./basket/model')
    expect(floor.basketNameOf).toBe(shared.basketNameOf)
    expect(shared.basketNameOf('BN-NZ-0000CV-A')).toBe('B-0000CV')
    expect(shared.basketNameOf('SAMPLE')).toBe('SAMPLE')
  })

  it('the board card, the basket window (title, the card preview) and the order\'s Baskets table draw the name; the code still opens it', () => {
    const card = src('../areas/production/baskets/view/BasketCard.tsx')
    expect(card).toContain('<bdi className="fw-bb-code">{basketNameOf(card.code)}</bdi>')
    expect(card).not.toContain('{card.code}</bdi>')
    const window = src('../areas/production/baskets/view/BasketWindow.tsx')
    expect(window).toContain("title={t('window.title', { code: basketNameOf(card.code) })}")
    expect(window).toContain('<bdi className="fw-bb-cardprev-id">{basketNameOf(card.code)}</bdi>')
    const table = src('../areas/sales/orders/record/view/production/FlowProduction.tsx')
    expect(table).toContain('{basketNameOf(card.code)}\n')
    expect(table).toContain('onClick={() => onOpen(card)}')
  })
})

describe('row 19 — an order that went out whole: its ready baskets say Shipped (P rec.js productionTab `b.shipped`)', () => {
  it('the Baskets table takes `shipped` from the order (SHIPPED, DELIVERED, CLOSED); a part shipped stays Ready to ship', () => {
    const table = src('../areas/sales/orders/record/view/production/FlowProduction.tsx')
    expect(table).toContain("<Tag tone=\"success\">{f(shipped ? 'owr.baskets.shipped' : 'baskets.ready')}</Tag>")
    const section = src('../areas/sales/orders/record/view/production/WorkOrdersSection.tsx')
    expect(section).toContain("const SHIPPED_WHOLE: readonly string[] = ['SHIPPED', 'DELIVERED', 'CLOSED']")
    expect(section).toContain('shipped={SHIPPED_WHOLE.includes(order.status)}')
    const words = (lang: string) => JSON.parse(readFileSync(new URL(`../../messages/${lang}/order-record-flow.json`, import.meta.url), 'utf8')).owr.baskets.shipped
    expect([words('en'), words('it')]).toEqual(['Shipped', 'Spedito'])
  })
})

describe('row 20 — the order\'s Baskets: "Someone is on it" where the site\'s law gate keeps the name (the lead 12-03 (a))', () => {
  it('the card carries `workerHidden`; the Worker cell says so, never "—" for a basket someone works', async () => {
    const { basketCardSchema } = await import('../lib/production/baskets-board')
    expect(basketCardSchema.parse({ bundleId: 'b-1', worker: null, workerHidden: true }).workerHidden).toBe(true)
    expect(basketCardSchema.parse({ bundleId: 'b-1', worker: null }).workerHidden).toBeUndefined()
    expect(src('../areas/sales/orders/record/view/production/FlowProduction.tsx')).toContain("{card.worker?.name ?? (card.workerHidden ? f('owr.baskets.someone') : '—')}")
    const words = (lang: string) => JSON.parse(readFileSync(new URL(`../../messages/${lang}/order-record-flow.json`, import.meta.url), 'utf8')).owr.baskets.someone
    expect([words('en'), words('it')]).toEqual(['Someone is on it', 'Qualcuno ci lavora'])
  })
})
