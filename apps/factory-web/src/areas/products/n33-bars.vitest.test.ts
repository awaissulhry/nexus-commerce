import { describe, expect, it } from 'vitest'
import { asked } from '../../list-frame/filters/testing/asked'
import * as changes from './changes/model'
import * as materials from './materials/model'
import * as colours from './colours/model'
import * as options from './options/model'
import { listWaiting } from './operations/depth/api'
import * as operations from './operations/model'
import * as projects from './projects/list-model'
import { listOrders, listReleased, listRequests } from './changes/api'
import { listRounds } from './samples/api'
import { listRules } from './sizes/depth/api'
import * as samples from './samples/model'
import * as depth from './sizes/depth/model'
import * as sizes from './sizes/model'

/**
 * N33 — the filter bars of the product lists, as their addresses: an older link shows in the bar, a tile and the bar stand side by
 * side (its number is its press), a change of the bar never leaves the older form beside the new one, and the address reads back.
 */

const params = (text: string) => new URLSearchParams(text)
/** The address after the bar changed to this term. */
const changed = <Address extends object>(bar: { change(address: Address, next: string): Partial<Address> }, address: Address, next: string): Address => ({ ...address, ...bar.change(address, next) })

describe('N33 Materials & trims', () => {
  const { MATERIAL_BAR: BAR, filtersOf, listQuery, searchOf, tileQuery } = materials
  const read = (text: string) => filtersOf(params(text), true)

  it('an older kind and the archived view show in the bar; a state asked looks in every material', () => {
    const old = read('view=archived&kind=LINING')
    expect(BAR.term(old)).toBe('status:ARCHIVED;kind:LINING')
    expect(listQuery(old, null)).toMatchObject({ status: 'ALL', f: 'status:ARCHIVED;kind:LINING' })
    expect(listQuery(read(''), null).f).toBeUndefined()
    expect(filtersOf(params('view=missingCost'), false).view).toBe('open')
  })

  it('several values, the address reads back, and the older kind is gone', () => {
    const picked = changed(BAR, read('kind=LINING&q=net'), 'kind:LINING,TEXTILE;colour:NERO;approval:BLOCKED')
    expect(searchOf(picked)).toBe(`?q=net&f=${encodeURIComponent('kind:LINING,TEXTILE;colour:NERO;approval:BLOCKED').replace(/%20/g, '+')}`)
    expect(read(searchOf(picked).slice(1))).toEqual(picked)
  })

  it('a view stands beside the bar, until the bar asks what the view speaks about', () => {
    const leather = read('view=leather')
    expect(changed(BAR, leather, 'status:ARCHIVED')).toMatchObject({ view: 'leather', f: 'status:ARCHIVED' })
    expect(changed(BAR, leather, 'kind:LINING')).toMatchObject({ view: 'open', f: 'kind:LINING' })
    expect(changed(BAR, read('view=unused'), 'used:yes')).toMatchObject({ view: 'open', f: 'used:yes' })
    expect(changed(BAR, read('view=missingCost'), 'supplier:01980000-0000-7000-8000-0000000000b1')).toMatchObject({ view: 'missingCost' })
    // Picking the view takes its field out of the bar; the rest stays. The tile's number is that press.
    const bar = read('kind=THREAD&f=colour:NERO;status:ARCHIVED')
    expect(BAR.view(bar, 'leather')).toEqual({ view: 'leather', kind: '', f: 'colour:NERO' })
    expect(tileQuery(bar, 'leather')).toEqual({ kind: ['LEATHER'], q: '', f: 'colour:NERO' })
    expect(tileQuery(bar, 'crvi')).toEqual({ requiresCrViTest: true, q: '', f: 'colour:NERO;kind:THREAD' })
  })
})

describe('N33 Samples & prototypes', () => {
  const { SAMPLE_BAR: BAR, addressOf, addressText, barChange } = samples
  const read = (text: string) => addressOf(params(text))
  const [jacket, gloves, customer, revision] = ['a1', 'a2', 'b1', 'c1'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string, string, string]

  it('the studio’s link, one kind, one customer and the internal rounds of an older link show in the bar', () => {
    expect(BAR.term(read(`kind=FIT&party=${customer}&style=${jacket}&revision=${revision}`))).toBe(`kind:FIT;customer:${customer};product:${jacket}`)
    expect(BAR.term(read('internal=1'))).toBe('internal:yes')
  })

  it('several values, and the address reads back; the pinned revision goes with its product', () => {
    const pinned = read(`style=${jacket}&revision=${revision}&q=race`)
    expect({ ...pinned, ...barChange(pinned, `product:${jacket};kind:FIT,PROTO`) }).toMatchObject({ style: jacket, revision, kind: null, f: 'kind:FIT,PROTO' })
    const two = { ...pinned, ...barChange(pinned, `product:${jacket},${gloves};owner:me;due:late`) }
    expect(two).toMatchObject({ style: null, revision: null, f: `product:${jacket},${gloves};owner:me;due:late` })
    expect(read(addressText(two).slice(1))).toEqual(two)
  })

  it('the page asks the server for the bar’s term', async () => {
    const asked: Record<string, unknown>[] = []
    const api = { get: async (_path: string, options: { query: Record<string, unknown> }) => (asked.push(options.query), {}) }
    await listRounds(api as never, { tile: null, revisionId: null, q: ' race ', f: BAR.term(read(`kind=FIT&party=${customer}&f=stage:SENT`)) })
    await listRounds(api as never, { tile: null, f: '' })
    expect(asked[0]).toMatchObject({ q: 'race', f: `stage:SENT;kind:FIT;customer:${customer}` })
    expect(asked[1]!.f).toBeUndefined()
  })

  it('a tile stands beside the bar, until the bar picks a stage the tile never shows', () => {
    const late = read('tile=LATE')
    expect({ ...late, ...barChange(late, 'stage:SENT') }).toMatchObject({ tile: 'LATE', f: 'stage:SENT' })
    expect(barChange(late, 'stage:SENT,DECIDED')).toMatchObject({ tile: null })
  })
})

describe('N33 the pages that read one of these lists for their own product', () => {
  it('the product’s record asks for its own changes and versions, its specification for the rules of its own size scale', async () => {
    const asked: Record<string, unknown>[] = []
    const api = { get: async (_path: string, options: { query: Record<string, unknown> }) => (asked.push(options.query), {}) } as never
    await listRequests(api, { tile: 'ALL', styleId: 's1' }, 50)
    await listOrders(api, { tile: 'ALL', styleId: 's1' }, 50)
    await listReleased(api, { styleId: 's1' })
    await listRules(api, { scaleId: 'z1', status: 'ACTIVE' })
    expect(asked).toMatchObject([{ styleId: 's1' }, { styleId: 's1' }, { styleId: 's1' }, { scaleId: 'z1' }])
    await listRequests(api, { tile: 'ALL', f: 'product:s1,s2' }, 50)
    expect(asked[4]).toMatchObject({ styleId: undefined, f: 'product:s1,s2' })
  })
})

describe('N33 Changes & versions', () => {
  const { addressOf, addressText, CHANGE_BAR: BAR, changesBar, listsOf, releasedBar, releasedTerm, tilePressed } = changes
  const read = (text: string) => addressOf(params(text))
  const [jacket, gloves] = ['a1', 'a2'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string]

  it('an older kind, the studio’s product and the older rows "Released" and "Rejected" show in the bar', () => {
    expect(BAR.term(read(`kind=order&style=${jacket}`))).toBe(`kind:order;product:${jacket}`)
    expect(read('tile=RELEASED')).toMatchObject({ tile: null, f: 'status:DONE,RELEASED' })
    expect(read('tile=REJECTED&f=status:OPEN')).toMatchObject({ tile: null, f: 'status:OPEN' })
  })

  it('several values, and the address reads back; a tile beside the bar, until the bar asks what the tile cannot show', () => {
    const triage = read('tile=TO_TRIAGE&q=collar')
    const two = { ...triage, ...changesBar(triage, `product:${jacket},${gloves};raised:this-week`) }
    expect(two).toMatchObject({ tile: 'TO_TRIAGE', style: null, f: `product:${jacket},${gloves};raised:this-week` })
    expect(read(addressText(two).slice(1))).toEqual(two)
    expect(changesBar(triage, 'kind:order,smv')).toMatchObject({ tile: null, f: 'kind:order,smv' })
    expect(changesBar(triage, 'status:RELEASED')).toMatchObject({ tile: null })
    expect(changesBar(triage, 'status:OPEN')).not.toHaveProperty('tile')
    // The tile says the state itself.
    expect(tilePressed({ ...two, tile: null, f: 'status:DRAFT;raised:this-week' }, 'TO_RELEASE')).toEqual({ view: 'changes', tile: 'TO_RELEASE', f: 'raised:this-week' })
  })

  it('only the kinds asked are read', () => {
    expect(listsOf(read('f=kind:request,smv'))).toEqual({ requests: { tile: 'ALL' }, orders: null, smv: 'all' })
  })

  it('the versions released have their own bar, with the product both links name', () => {
    const released = read(`view=released&style=${jacket}&f2=released:last-30-days`)
    expect(releasedTerm(released)).toBe(`released:last-30-days;product:${jacket}`)
    const next = { ...released, ...releasedBar(released, `product:${jacket},${gloves}`) }
    expect(addressText(next)).toBe(`?view=released&f2=${encodeURIComponent(`product:${jacket},${gloves}`)}`)
    expect(read(addressText(next).slice(1))).toEqual(next)
  })
})

describe('N33 Projects', () => {
  const { addressOf, addressText, barNarrows, PROJECT_BAR: BAR, queryOf, targetDoor } = projects
  const read = (text: string) => addressOf(params(text))
  const [alpha, beta, lead] = ['b1', 'b2', 'd1'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string, string]

  it('the older terms show in the bar; a view that is a status says it', () => {
    expect(BAR.term(read(`view=onHold&lead=${lead}&target=THIS_MONTH&office=1`))).toBe(`lead:${lead};status:ON_HOLD;internal:yes;due:this-month`)
    expect(barNarrows(read('view=closed'))).toBe(false)
    expect(barNarrows(read('view=closed&season=FW27'))).toBe(true)
  })

  it('several values, the older terms gone, and the address reads back', () => {
    const two = changed(BAR, read(`view=active&party=${alpha}&target=OVERDUE&q=line`), `customer:${alpha},${beta};status:ACTIVE,ON_HOLD;linked:Quote,SalesOrder`)
    expect(two).toMatchObject({ view: 'all', party: null, target: null, f: `customer:${alpha},${beta};status:ACTIVE,ON_HOLD;linked:Quote,SalesOrder` })
    expect(read(addressText(two).slice(1))).toEqual(two)
    expect(queryOf(two)).toMatchObject({ view: 'ALL', q: 'line', f: two.f })
  })

  it('Clear goes back to My projects, the view the list opens with', () => {
    expect(changed(BAR, read('view=closed'), '')).toMatchObject({ view: 'mine', f: '' })
    expect(changed(BAR, read('view=all&f=status:ACTIVE,CLOSED'), '')).toMatchObject({ view: 'mine', f: '' })
    expect(changed(BAR, read('view=all&f=linked:Quote'), '')).toMatchObject({ view: 'all', f: '' })
  })

  it('My projects stays beside every status; By outside company holds active projects only; a cell’s door keeps the rest', () => {
    expect(changed(BAR, read(''), 'status:CLOSED')).toMatchObject({ view: 'mine', f: 'status:CLOSED' })
    expect(changed(BAR, read('view=party'), 'status:CLOSED')).toMatchObject({ view: 'closed', f: '' })
    expect(changed(BAR, read('view=party'), 'linked:Quote')).toMatchObject({ view: 'party' })
    expect(BAR.view(read('f=status:CLOSED;linked:Quote'), 'onHold')).toEqual({ view: 'onHold', f: 'linked:Quote' })
    expect(targetDoor(read('f=due:today;linked:Quote'), 'OVERDUE')).toMatchObject({ f: 'due:late;linked:Quote' })
  })
})

describe('N33 Operations', () => {
  const { OPERATION_BAR: BAR, filtersOf, listQuery, searchOf, tileQuery } = operations
  const read = (text: string) => filtersOf(params(text))

  it('an older department and the archived view show in the bar; a status asked looks in every operation', () => {
    expect(BAR.term(read('view=archived&kind=SEWING'))).toBe('status:ARCHIVED;department:SEWING')
    expect(listQuery(read('view=archived'), null)).toMatchObject({ status: 'ALL', f: 'status:ARCHIVED' })
    expect(listQuery(read('view=unused'), null)).toMatchObject({ usage: 'UNUSED', f: undefined })
  })

  it('several values (a machine with a comma in its name), and the address reads back', () => {
    const two = changed(BAR, read('kind=SEWING&q=zip'), 'department:SEWING,CUTTING;machine:Piana%2C 1 ago;minutes>=2;minutes<=10')
    expect(two).toMatchObject({ kind: '', f: 'department:SEWING,CUTTING;machine:Piana%2C 1 ago;minutes>=2;minutes<=10' })
    expect(read(searchOf(two).slice(1))).toEqual(two)
  })

  it('a tile counts its press: under the search and the bar, without what its own view says', () => {
    const both = read('q=zip&f=used:yes;status:ARCHIVED;skill:Cucitrice')
    expect(tileQuery(both, 'unused')).toEqual({ usage: 'UNUSED', q: 'zip', f: 'skill:Cucitrice' })
    expect(BAR.view(both, 'unused')).toMatchObject({ view: 'unused', f: 'skill:Cucitrice' })
    expect(changed(BAR, read('view=unused'), 'used:yes')).toMatchObject({ view: 'open', f: 'used:yes' })
    expect(changed(BAR, read('view=differs'), 'department:SEWING')).toMatchObject({ view: 'differs' })
  })

  it('the SMV changes waiting have their own term: a change of one bar keeps the other, and their read sends it', async () => {
    const page = read('view=smv&q=zip&f=department:SEWING&f2=direction:FEWER')
    expect(page.f2).toBe('direction:FEWER')
    expect(read(searchOf(page).slice(1))).toEqual(page)
    expect(changed(BAR, page, 'machine:Piana')).toMatchObject({ view: 'smv', f2: 'direction:FEWER' })
    expect({ ...page, ...BAR.view(page, 'unused') }).toMatchObject({ view: 'unused', f: 'department:SEWING', f2: 'direction:FEWER' })
    expect(JSON.stringify([listQuery(page, null), tileQuery(page, 'unused')])).not.toContain('direction')
    expect(await asked((api) => listWaiting(api, 'c1', 200, page.f2))).toMatchObject({ path: '/product/minutes/waiting', query: { companyId: 'c1', f2: 'direction:FEWER', limit: '200' } })
    expect((await asked((api) => listWaiting(api, null, 1))).query).toEqual({ limit: '1' })
  })
})

describe('N33 Colours & artwork', () => {
  const { COLOUR_BAR: BAR, countsQuery, filtersOf, listQuery, searchOf, setsBar, setsShown, setsTerm } = colours
  const read = (text: string) => filtersOf(params(text))
  const brand = '01980000-0000-7000-8000-0000000000c1'

  it('an older system, family and the archived view show in the bar; a system nobody knows is still named by the API', () => {
    expect(BAR.term(read('view=archived&system=ral&family= Nero '))).toBe('status:ARCHIVED;system:RAL;family:nero')
    expect(listQuery(read('view=archived'), null)).toMatchObject({ view: 'all', f: 'status:ARCHIVED' })
    expect(listQuery(read('system=XYZ'), null)).toMatchObject({ view: 'active', system: 'XYZ', f: undefined })
  })

  it('several values, and the address reads back', () => {
    const two = changed(BAR, read('system=RAL&q=90&sets=active'), 'system:RAL,OWN;family:nero,blu notte;photo:no')
    expect(two).toMatchObject({ system: '', f: 'system:RAL,OWN;family:nero,blu notte;photo:no', sets: 'active' })
    expect(read(searchOf(two).slice(1))).toEqual(two)
  })

  it('"Unused" is an active colour: beside the bar until an archived one is asked', () => {
    expect(changed(BAR, read('view=unused'), 'status:ACTIVE')).toMatchObject({ view: 'unused', f: 'status:ACTIVE' })
    expect(listQuery(read('view=unused&f=status:ACTIVE'), null)).toMatchObject({ view: 'unused', f: 'status:ACTIVE' })
    expect(changed(BAR, read('view=unused'), 'status:ARCHIVED')).toMatchObject({ view: 'archived', f: '' })
  })

  it('the branding sets have their own bar, and each tile counts its press', () => {
    const page = read(`sets=active&f2=customer:${brand}&f=photo:yes&q=90`)
    expect(setsTerm(page)).toBe(`customer:${brand};status:ACTIVE`)
    expect(countsQuery(page)).toEqual({ q: '90', f: 'photo:yes', f2: `customer:${brand}` })
    expect({ ...page, ...setsBar(page, `status:ARCHIVED;customer:${brand}`) }).toMatchObject({ sets: 'archived', f: 'photo:yes', f2: `customer:${brand}` })
    expect(setsShown(read('f2=status:ARCHIVED'), 'active')).toEqual({ sets: 'active', f2: '' })
  })
})

describe('N33 Options & rules', () => {
  const { filtersOf, listQueryOf, OPTION_BAR: BAR, outsidePressed, pressOutside, searchOf } = options
  const read = (text: string) => filtersOf(params(text))
  const [jacket, gloves] = ['a1', 'a2'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string]

  it('the studio’s product, an older kind, the tile and the archived view show in the bar', () => {
    expect(BAR.term(read(`view=archived&kind=MULTI&outside=1&style=${jacket}`))).toBe(`product:${jacket};status:ARCHIVED;kind:MULTI;outside:yes`)
    expect(listQueryOf(read('view=archived&q=perf'))).toEqual({ query: { status: 'ALL', q: 'perf', f: 'status:ARCHIVED' }, ignored: [] })
  })

  it('one product stays the page’s own (its options show beneath); two are the bar’s, and the address reads back', () => {
    const one = changed(BAR, read('kind=MULTI'), `kind:MULTI,SINGLE;product:${jacket}`)
    expect(one).toMatchObject({ style: jacket, kind: '', f: 'kind:MULTI,SINGLE' })
    const two = changed(BAR, one, `product:${jacket},${gloves}`)
    expect(two).toMatchObject({ style: null, f: `product:${jacket},${gloves}` })
    for (const address of [one, two]) expect(read(searchOf(address).slice(1))).toEqual(address)
  })

  it('the tile "outside its certificate" is the bar’s own field: pressed, and pressed again', () => {
    const on = { ...read('f=kind:MULTI'), ...pressOutside(read('f=kind:MULTI')) }
    expect(on.f).toBe('kind:MULTI;outside:yes')
    expect(outsidePressed(on)).toBe(true)
    expect(outsidePressed(read('outside=1'))).toBe(true)
    expect({ ...on, ...pressOutside(on) }.f).toBe('kind:MULTI')
    expect(outsidePressed(read('f=outside:no'))).toBe(false)
  })
})

describe('N33 Sizes & measurements: one bar per view', () => {
  const { depthFiltersOf, depthSearch, POM_BAR, pomQuery, RULE_BAR, ruleQuery, TEMPLATE_BAR, templateQuery } = depth
  const read = (text: string) => depthFiltersOf(params(text))
  const [race, kids] = ['a1', 'a2'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string]

  it('size scales: the archived view shows as the Status; "used" beside it; the address reads back', () => {
    const { filtersOf, listQuery, SCALE_BAR: BAR, searchOf } = sizes
    const old = filtersOf(params('view=archived&q=EU'))
    expect(BAR.term(old)).toBe('status:ARCHIVED')
    expect(listQuery(old)).toEqual({ status: 'ALL', q: 'EU', f: 'status:ARCHIVED' })
    const next = changed(BAR, old, 'status:ACTIVE,ARCHIVED;used:no')
    expect(next).toEqual({ view: 'all', q: 'EU', f: 'status:ACTIVE,ARCHIVED;used:no' })
    expect(filtersOf(params(searchOf(next).slice(1)))).toEqual(next)
  })

  it('points of measure: an older kind and state show in the bar; several zones at once', () => {
    const old = read('view=poms&status=archived&kind=BODY')
    expect(POM_BAR.term(old)).toBe('status:ARCHIVED;kind:BODY')
    expect(pomQuery(old)).toEqual({ q: '', f: 'status:ARCHIVED;kind:BODY', status: 'ALL' })
    const next = changed(POM_BAR, read('view=poms&kind=BODY&q=giro'), 'kind:BODY,GARMENT;zone:UPPER,ARMS')
    expect(next).toMatchObject({ kind: null, f: 'kind:BODY,GARMENT;zone:UPPER,ARMS', q: 'giro' })
    expect(read(depthSearch('poms', next).slice(1))).toEqual(next)
  })

  it('grade rules: one size scale stays the address’s own (New grade rule starts with it), two are the bar’s', () => {
    const one = read(`view=rules&scale=${race}`)
    expect(ruleQuery(one)).toEqual({ q: '', f: `sizeScale:${race}`, status: 'ACTIVE' })
    const two = changed(RULE_BAR, one, `sizeScale:${race},${kids};status:ARCHIVED`)
    expect(two).toMatchObject({ scaleId: null, status: 'archived', f: `sizeScale:${race},${kids}` })
    expect(read(depthSearch('rules', two).slice(1))).toEqual(two)
  })

  it('measurement templates: the product type and the state', () => {
    expect(templateQuery(read('view=templates&status=all&f=type:JACKET,SUIT'))).toEqual({ q: '', f: 'type:JACKET,SUIT', status: 'ALL' })
    expect(changed(TEMPLATE_BAR, read('view=templates&status=archived'), '')).toMatchObject({ status: 'open', f: '' })
  })
})
