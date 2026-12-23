import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MARK_OWN_ROWS_MAX } from '@nexus/factory-domain/shipping/packaging/rules'
import { createApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { changeTemplate, createTemplate, listCustomers, listTemplates, logoAddress, ourLogoOf, switchOffTemplate, testLabel } from './api'
import { designScreen, SEED_CUSTOMERS, SEED_LOGO, SEED_ROWS, SEED_TEMPLATES, seedModel, seedTemplate } from './fixtures'
import { inkOf, inkPictureAt, onClearGround, trimmedArea } from './logo-ink'
import {
  addable,
  addField,
  addOwn,
  bodyOf,
  choiceOf,
  chosenOf,
  CODE_PART,
  customerName,
  firstRefused,
  formOf,
  isNew,
  labelProblem,
  logoPart,
  logoProblem,
  mayRemove,
  moveRows,
  nameNotPrinted,
  openForm,
  ownLabels,
  pictureOf,
  printHeld,
  putBack,
  removeHeld,
  removeLogo,
  rename,
  rowProblems,
  rowsOn,
  saveHeld,
  sameLabel,
  setBig,
  setCode,
  setLogo,
  setPerShipment,
  setText,
  startForm,
  takeOff,
  usualName,
  withoutLabel,
} from './model'
import { keptFocus } from './use-kept-focus'
import { BoxLabelsView } from './view/BoxLabelsView'
import { LabelPicture } from './view/LabelPicture'

/** Shipping › Box labels (design 2, 2026-12-22): the page's rules, its API and its drawing. Made-up data only (Seed …). */

const form = formOf(SEED_TEMPLATES[1]!)
const ids = (value: typeof form) => rowsOn(value).map((row) => row.id)

describe('what is on the label', () => {
  it('a field taken off goes to "Add to the label" with its name and size, and comes back last', () => {
    const named = setBig(rename(form, 'STYLE', 'Model'), 'STYLE', true)
    const off = takeOff(named, 'STYLE')
    expect(ids(off)).not.toContain('STYLE')
    expect(addable(off).fields).toContain('STYLE')
    const back = addField(off, 'STYLE')
    expect(rowsOn(back).at(-1)).toMatchObject({ id: 'STYLE', on: true, name: 'Model', big: true })
    expect(back.rows.filter((row) => row.id === 'STYLE')).toHaveLength(1)
    // Added twice: once on the label.
    expect(addField(back, 'STYLE')).toBe(back)
  })

  it('the picture\'s own list: what is not on it, in the picture\'s order', () => {
    expect(addable(form).fields).toEqual(['SENDER', 'ORDER_NUMBER', 'SHIPMENT_NUMBER', 'GROSS_WEIGHT', 'NET_WEIGHT', 'DIMENSIONS', 'BATCH', 'ORIGIN'])
  })

  it('their style code can never print: not offered, not even after it is taken off a kept label that has it', () => {
    const row = { id: 'CUSTOMER_STYLE', kind: 'FIELD', field: 'CUSTOMER_STYLE', on: true, name: null, big: false } as const
    const kept = { ...form, rows: [...form.rows, row] }
    expect(ids(kept)).toContain('CUSTOMER_STYLE')
    expect(addable(takeOff(kept, 'CUSTOMER_STYLE')).fields).not.toContain('CUSTOMER_STYLE')
  })

  it('rows move; the rows off the label stay after them, a row the list left out is kept', () => {
    const off = takeOff(form, 'COLOUR')
    const moved = moveRows(off, ['care', 'CARTON_NUMBER', 'nobody'])
    expect(ids(moved).slice(0, 2)).toEqual(['care', 'CARTON_NUMBER'])
    expect(ids(moved)).toHaveLength(ids(off).length)
    expect(moved.rows.at(-1)).toMatchObject({ id: 'COLOUR', on: false })
  })

  it('a name typed as the usual word is no name of his own; an emptied one saves as none', () => {
    expect(rename(form, 'SIZES', 'Sizes', 'Sizes').rows.find((row) => row.id === 'SIZES')).toMatchObject({ name: null })
    expect(rename(form, 'SIZES', 'Size run', 'Sizes').rows.find((row) => row.id === 'SIZES')).toMatchObject({ name: 'Size run' })
    expect(bodyOf(rename(form, 'SIZES', '  ', 'Sizes')).rows.find((row) => row.id === 'SIZES')).toMatchObject({ name: null })
  })

  it('logos: up to two, changed in place, the same picture never twice', () => {
    const second = setLogo(form, 1, { fileId: 'seed-2', name: 'two.png' })
    expect(second.logos.map((logo) => logo.fileId)).toEqual([SEED_LOGO.fileId, 'seed-2'])
    expect(setLogo(second, 2, { fileId: 'seed-3', name: 'three.png' })).toBe(second)
    expect(setLogo(second, 1, SEED_LOGO)).toBe(second)
    expect(setLogo(second, 0, { fileId: 'seed-3', name: 'three.png' }).logos.map((logo) => logo.fileId)).toEqual(['seed-3', 'seed-2'])
    expect(removeLogo(second, 0).logos.map((logo) => logo.fileId)).toEqual(['seed-2'])
    expect(logoProblem({ type: 'image/gif', size: 10 })?.key).toBe('logo.problem.type')
    expect(logoProblem({ type: 'image/png', size: 1024 * 1024 + 1 })?.key).toBe('logo.problem.size')
    expect(logoProblem({ type: 'image/png', size: 1024 * 1024 })).toBeNull()
  })
})

describe('rows of his own', () => {
  it('the same text on every box, or typed on each shipment: switching back keeps the text on the page', () => {
    const same = setText(addOwn(form, 'mine'), 'mine', 'Keep dry')
    expect(bodyOf(same).rows.at(-1)).toMatchObject({ kind: 'OWN', id: 'mine', name: '', text: 'Keep dry', perShipment: false })
    const typed = rename(setPerShipment(same, 'mine', true), 'mine', 'Pallet')
    expect(bodyOf(typed).rows.at(-1)).toMatchObject({ name: 'Pallet', text: null, perShipment: true })
    expect(bodyOf(setPerShipment(typed, 'mine', false)).rows.at(-1)).toMatchObject({ text: 'Keep dry' })
    expect(rowProblems(same)).toEqual({})
    expect(rowProblems(typed)).toEqual({})
  })

  it('one that says nothing is not saved and stops nothing; one without its name or its text says which', () => {
    const empty = addOwn(form, 'mine')
    expect(bodyOf(empty).rows.some((row) => row.id === 'mine')).toBe(false)
    expect(sameLabel(empty, form)).toBe(true)
    expect(rowProblems(empty)).toEqual({})
    expect(takeOff(empty, 'mine').rows.some((row) => row.id === 'mine')).toBe(false)
    expect(rowProblems(rename(empty, 'mine', 'Handle with care')).mine?.text?.key).toBe('row.problem.text')
    expect(rowProblems(setPerShipment(empty, 'mine', true)).mine?.name?.key).toBe('row.problem.name')
    // Taken off unfinished, it is gone: nothing out of sight may stop Save.
    expect(takeOff(rename(empty, 'mine', 'Handle with care'), 'mine')).toEqual(form)
  })

  it('taken off, it is offered again as it was; those off make room for new ones at the limit', () => {
    const off = takeOff(form, 'season')
    expect(addable(off).own.map((row) => row.id)).toEqual(['season'])
    expect(rowsOn(putBack(off, 'season')).at(-1)).toMatchObject({ id: 'season', name: 'Season', perShipment: true })
    let full = off
    for (let n = 0; n < MARK_OWN_ROWS_MAX + 3; n++) full = setText(addOwn(full, `own-${n}`), `own-${n}`, `Text ${n}`)
    expect(full.rows.filter((row) => row.kind === 'OWN')).toHaveLength(MARK_OWN_ROWS_MAX)
    expect(rowProblems(full)).toEqual({})
  })
})

describe('nothing is required', () => {
  it('no row, no logo, no QR code: a whole label, and Save takes it', () => {
    let empty = setCode(removeLogo(form, 0), false)
    for (const id of ids(empty)) empty = takeOff(empty, id)
    expect(rowsOn(empty)).toEqual([])
    expect(rowProblems(empty)).toEqual({})
    expect(bodyOf({ ...empty, rows: [] })).toEqual({ rows: [], logos: [], showCode: false, language: 'en' })
    expect(saveHeld(seedModel({ form: empty, dirty: true }))).toBeNull()
    expect(pictureOf(empty, null, 'Sample').blocks).toEqual([])
  })
})

describe('one part, chosen on the label or in the list', () => {
  it('a part stays chosen while the label holds it', () => {
    expect(chosenOf(form, 'SIZES')).toBe('SIZES')
    expect(chosenOf(takeOff(form, 'SIZES'), 'SIZES')).toBeNull()
    expect(chosenOf(form, CODE_PART)).toBe(CODE_PART)
    expect(chosenOf(setCode(form, false), CODE_PART)).toBeNull()
    // The place of the next logo is a choice; a third never.
    expect(chosenOf(form, logoPart(0))).toBe('logo:0')
    expect(chosenOf(form, logoPart(1))).toBe('logo:1')
    expect(chosenOf(setLogo(form, 1, { fileId: 'seed-2', name: 'two.png' }), logoPart(2))).toBeNull()
  })

  it('every row that prints is a part of the picture with its own id', () => {
    const { blocks } = pictureOf(form, 'Seed Customer One', 'Sample')
    expect(blocks.map((block) => block.kind)).toEqual(['hero', 'address', 'tables', 'facts', 'framed'])
    expect(blocks[0]).toMatchObject({ box: { id: 'CARTON_NUMBER' }, pieces: { id: 'QUANTITY' } })
    expect(blocks[1]).toMatchObject({ part: { id: 'SHIP_TO' }, lines: ['Seed Customer One', expect.any(String), expect.any(String), 'ITALY'], big: true, deliverTo: true })
    expect(blocks[2]).toEqual({ kind: 'tables', sizes: 'SIZES', title: null, style: 'STYLE', colour: 'COLOUR', bigHead: false, big: false })
    expect(blocks[3]).toMatchObject({ parts: [{ id: 'CUSTOMER_ORDER', label: 'PO' }, { id: 'season', label: 'Season', text: 'SS27' }] })
    expect(blocks[4]).toMatchObject({ part: { id: 'care', label: '', text: 'Keep dry. Max 5 boxes high.' } })
  })

  it('without Sizes, style and colour are small rows; a name for Sizes prints above the tables; the box and its pieces apart are two lines', () => {
    const { blocks } = pictureOf(takeOff(form, 'SIZES'), null, 'Sample')
    expect(blocks.some((block) => block.kind === 'tables')).toBe(false)
    expect(blocks.find((block) => block.kind === 'facts')).toMatchObject({ parts: [{ id: 'STYLE' }, { id: 'COLOUR' }, { id: 'CUSTOMER_ORDER' }, { id: 'season' }] })
    expect(pictureOf(rename(form, 'SIZES', 'Size run'), null, 'Sample').blocks.find((block) => block.kind === 'tables')).toMatchObject({ title: 'Size run' })
    expect(pictureOf(moveRows(form, ['CARTON_NUMBER', 'SHIP_TO', 'QUANTITY']), null, 'Sample').blocks.filter((block) => block.kind === 'hero')).toHaveLength(2)
  })

  it('the usual word of a field comes from the printer\'s own words, in the label\'s language', () => {
    expect(usualName('SIZES', 'en')).toBe('Sizes')
    expect(usualName('SIZES', 'it')).toBe('Taglie')
    expect(usualName('CUSTOMER_STYLE', 'en')).toBeNull()
    // The list calls a row what the label prints for it (the approved picture's words).
    for (const locale of LOCALES) for (const field of ['CUSTOMER_ORDER', 'SHIP_TO', 'DIMENSIONS'] as const) expect(CATALOGUE[locale]['warehouse-box-labels']![`field.${field}`], `${field} ${locale}`).toBe(usualName(field, locale))
  })
})

describe('what the page says instead of nothing', () => {
  it('Style and Colour print no name while Sizes is on; without Sizes they do; no other row says so', () => {
    const of = (value: typeof form, id: string) => value.rows.find((row) => row.id === id)!
    expect([nameNotPrinted(form, of(form, 'STYLE')), nameNotPrinted(form, of(form, 'COLOUR'))]).toEqual([true, true])
    expect([nameNotPrinted(form, of(form, 'SIZES')), nameNotPrinted(form, of(form, 'season'))]).toEqual([false, false])
    const without = takeOff(form, 'SIZES')
    expect(nameNotPrinted(without, of(without, 'STYLE'))).toBe(false)
    // As the label itself has it.
    expect(JSON.stringify(pictureOf(rename(form, 'STYLE', 'ZZ STYLE'), null, 'Sample').blocks)).not.toContain('ZZ STYLE')
    expect(JSON.stringify(pictureOf(rename(without, 'STYLE', 'ZZ STYLE'), null, 'Sample').blocks)).toContain('ZZ STYLE')
  })

  it('a refused Save names the first unfinished row as the list has it, and the field that is missing', () => {
    expect(firstRefused(form)).toBeNull()
    const two = addOwn(addOwn(form, 'a'), 'b')
    expect(firstRefused(rename(two, 'b', 'Handle with care'))).toEqual({ id: 'b', field: 'text' })
    expect(firstRefused(setPerShipment(setText(two, 'a', 'x'), 'a', true))).toEqual({ id: 'a', field: 'name' })
  })

  it('"Label for a customer…": being read, not read, nobody, none left and free ones are five things', () => {
    const of = (customers: Parameters<typeof choiceOf>[0]['customers']) => choiceOf(seedModel({ customers }))
    expect(of({ state: 'loading' }).state).toBe('loading')
    expect(of({ state: 'error', problem: { key: 'problem.read.unavailable' } }).state).toBe('error')
    expect(of({ state: 'ready', value: [] }).state).toBe('nobody')
    expect(of({ state: 'ready', value: SEED_CUSTOMERS.slice(0, 1) }).state).toBe('none')
    expect(of({ state: 'ready', value: SEED_CUSTOMERS })).toEqual({ state: 'choose', customers: [SEED_CUSTOMERS[1]] })
  })
})

describe('a logo as it prints', () => {
  const pixels = (...values: readonly (readonly [number, number, number, number])[]) => new Uint8ClampedArray(values.flat())
  it('colours become ink or paper; a pale logo is stretched to black; a white one on nothing prints by its shape', () => {
    expect(inkOf(pixels([200, 30, 30, 255], [255, 255, 255, 255]), false)).toEqual([true, false])
    expect(inkOf(pixels([210, 210, 210, 255], [255, 255, 255, 255]), false)).toEqual([true, false])
    expect(inkOf(pixels([255, 255, 255, 255], [255, 255, 255, 0]), true)).toEqual([true, false])
    expect(inkOf(pixels([255, 255, 255, 255], [255, 255, 255, 255]), false)).toBeNull()
  })

  it('a white logo that fills its trimmed area shows: the clear ground is looked for before the trim, as on paper', () => {
    const [clear, white] = [[0, 0, 0, 0], [255, 255, 255, 255]] as const
    const whole = pixels(clear, clear, clear, clear, white, clear, clear, clear, clear)
    expect(trimmedArea(whole, 3, 3)).toEqual({ x: 1, y: 1, width: 1, height: 1 })
    expect(onClearGround(whole)).toBe(true)
    expect(onClearGround(pixels(white))).toBe(false)
    expect(inkOf(pixels(white), onClearGround(whole))).toEqual([true])
  })

  it('its empty border goes, so the second logo ends at the label\'s right edge', () => {
    const white = [255, 255, 255, 255] as const
    const ink = [0, 0, 0, 255] as const
    expect(trimmedArea(pixels(white, white, white, white, ink, white, white, white, white), 3, 3)).toEqual({ x: 1, y: 1, width: 1, height: 1 })
    expect(trimmedArea(pixels(white, white), 2, 1)).toEqual({ x: 0, y: 0, width: 2, height: 1 })
  })
})

describe('whose label, and what is not saved', () => {
  it('a customer without a label starts from the one for all; with none at all, from what prints today', () => {
    expect(openForm(SEED_TEMPLATES, SEED_CUSTOMERS[1]!.id, 'en')).toEqual(formOf(SEED_TEMPLATES[0]!))
    expect(openForm([], null, 'it')).toEqual(startForm('it'))
    expect(openForm([seedTemplate({ active: false })], null, 'en')).toEqual(startForm('en'))
    expect(ownLabels(SEED_TEMPLATES).map((template) => template.party?.legalName)).toEqual(['Seed Customer One'])
    expect(customerName(seedModel({ partyId: SEED_CUSTOMERS[1]!.id }))).toBe('Seed Customer Two')
    expect(customerName(seedModel({ partyId: null }))).toBeNull()
  })

  it('an own label may be switched off by who may change it; then they start from the label for all, and may get an own one again', () => {
    expect(mayRemove(seedModel())).toBe(true)
    expect(mayRemove(seedModel({ partyId: null }))).toBe(false)
    expect(mayRemove(seedModel({ partyId: SEED_CUSTOMERS[1]!.id }))).toBe(false)
    expect(mayRemove(seedModel({ can: { view: true, manage: false, upload: false, customers: true } }))).toBe(false)
    expect(removeHeld(seedModel({ busy: 'save' }))?.key).toBe('held.busy')
    const left = withoutLabel(SEED_TEMPLATES, SEED_TEMPLATES[1]!.id)
    expect(ownLabels(left)).toEqual([])
    const party = SEED_CUSTOMERS[0]!.id
    expect(openForm(left, party, 'en')).toEqual(formOf(SEED_TEMPLATES[0]!))
    const again = seedModel({ templates: { state: 'ready', value: left }, partyId: party, form: openForm(left, party, 'en') })
    // Save makes a new one (createTemplate), it never wakes the old one up.
    expect(isNew(again)).toBe(true)
    expect(saveHeld(again)).toBeNull()
    expect(customerName(again)).toBe('Seed Customer One')
  })

  it('a change taken back is no change', () => {
    const changed = setBig(form, 'SIZES', true)
    expect(sameLabel(changed, form)).toBe(false)
    expect(sameLabel(setBig(changed, 'SIZES', false), form)).toBe(true)
    expect(sameLabel(setCode(form, false), form)).toBe(false)
  })

  it('Save waits for a change, except on a label not made yet; without the right both buttons say why', () => {
    expect(saveHeld(seedModel())?.key).toBe('held.nothing')
    expect(saveHeld(seedModel({ dirty: true }))).toBeNull()
    const fresh = seedModel({ partyId: SEED_CUSTOMERS[1]!.id })
    expect(isNew(fresh)).toBe(true)
    expect(saveHeld(fresh)).toBeNull()
    const reader = seedModel({ can: { view: true, manage: false, upload: true, customers: true }, dirty: true })
    expect([saveHeld(reader)?.key, printHeld(reader)?.key]).toEqual(['held.readOnly', 'held.readOnly'])
    // A test label prints what is on the screen, saved or not.
    expect(printHeld(seedModel({ dirty: true }))).toBeNull()
  })

  it('a label changed elsewhere is said so, and may be loaded again', () => {
    expect(labelProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'body/version', message: 'x' }]))).toEqual({ words: { key: 'problem.moved' }, stale: true })
    expect(labelProblem(new ApiError('invalid', 400, 'invalid', 'x', null, [{ path: 'body/logos/0/fileId', message: 'x' }])).words.key).toBe('problem.logo')
    expect(labelProblem(new Error('x')).words.key).toBe('problem.internal')
  })
})

describe('the API', () => {
  const answering = (answer: unknown, status = 200) => {
    const calls: { url: string; method: string; body: unknown }[] = []
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined })
      return new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof globalThis.fetch
    return { api: createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' }), calls }
  }

  it('reads the labels with their rows; an answer in another shape is refused', async () => {
    const { api, calls } = answering({ templates: SEED_TEMPLATES })
    expect(await listTemplates(api, 'seed-company')).toEqual(SEED_TEMPLATES)
    expect(calls[0]!.url).toBe('/api/shipping/packaging/mark-templates?companyId=seed-company&active=true')
    await expect(listTemplates(answering({ templates: [{ ...SEED_TEMPLATES[0], rows: [{ id: 'x', kind: 'OTHER' }] }] }).api, 'seed-company')).rejects.toMatchObject({ kind: 'contract' })
  })

  it('reads every customer that may have a label, page by page, whatever their status', async () => {
    const urls: string[] = []
    const fetch = (async (url: string) => {
      urls.push(url)
      return new Response(JSON.stringify(url.includes('cursor=') ? { parties: [SEED_CUSTOMERS[1]], nextCursor: null } : { parties: [SEED_CUSTOMERS[0]], nextCursor: 'seed-next' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof globalThis.fetch
    const api = createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' })
    expect(await listCustomers(api, 'seed-company')).toEqual(SEED_CUSTOMERS)
    expect(urls).toHaveLength(2)
    expect(urls[1]).toContain('cursor=seed-next')
    expect(urls.some((url) => url.includes('status='))).toBe(false)
  })

  it('makes, changes and tries a label with the same body; a logo goes as its file alone', async () => {
    const body = bodyOf(form)
    expect(body.logos).toEqual([{ fileId: SEED_LOGO.fileId }])
    const made = answering({ template: SEED_TEMPLATES[1] }, 201)
    await createTemplate(made.api, 'seed-company', 'seed-party', body, 'k1')
    expect(made.calls[0]).toMatchObject({ method: 'POST', body: { companyId: 'seed-company', partyId: 'seed-party', showCode: true, language: 'en' } })
    const kept = answering({ template: SEED_TEMPLATES[1] })
    await changeTemplate(kept.api, { id: 'seed-t', version: 3 }, body, 'k2')
    expect(kept.calls[0]).toMatchObject({ method: 'PATCH', url: '/api/shipping/packaging/mark-templates/seed-t', body: { version: 3 } })
    const off = answering({ template: { ...SEED_TEMPLATES[1], active: false } })
    expect((await switchOffTemplate(off.api, { id: 'seed-t', version: 3 }, 'k3')).active).toBe(false)
    expect(off.calls[0]).toEqual({ method: 'PATCH', url: '/api/shipping/packaging/mark-templates/seed-t', body: { version: 3, active: false } })
    const tried = answering({})
    await testLabel(tried.api, 'seed-company', null, body)
    expect(tried.calls[0]).toMatchObject({ method: 'POST', url: '/api/shipping/packaging/mark-templates/test-label', body: { companyId: 'seed-company', partyId: null, rows: body.rows } })
  })

  it('"Our logo" is the file of the company\'s branding; without one there is none', () => {
    expect(ourLogoOf('/branding/public/seed-company/logo/seed-file')).toEqual({ fileId: 'seed-file', src: '/api/branding/public/seed-company/logo/seed-file' })
    expect(ourLogoOf(null)).toBeNull()
  })
})

describe('a saved logo after a reload', () => {
  afterEach(() => vi.unstubAllGlobals())
  const link = (url: string) =>
    createApiClient({
      baseUrl: '/api',
      fetch: (async () => new Response(JSON.stringify({ download: { method: 'GET', url, headers: {}, expiresAt: '2026-12-22T12:00:00.000Z' } }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof globalThis.fetch,
      company: 'DEMO',
      csrfToken: () => 'csrf-demo',
    })

  it('is read where the browser reaches it, and that address is what is left when it cannot be read', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return new Response(null, { status: 404 })
    })
    const address = await logoAddress(link('/local-files?token=seed.seed'), 'seed-file')
    expect(await inkPictureAt(address)).toBe('/api/local-files?token=seed.seed')
    expect(asked).toEqual(['/api/local-files?token=seed.seed'])
    expect(await logoAddress(link('https://files.example/seed'), 'seed-file')).toBe('https://files.example/seed')
  })
})

describe('the keyboard keeps its place when a pressed button is drawn anew', () => {
  const place = (id: string, isConnected: boolean) => ({ id, isConnected, focus: vi.fn() }) as unknown as HTMLElement
  const page = (there: readonly HTMLElement[], active: HTMLElement | null = null) => {
    const body = place('', true)
    return { body, activeElement: active ?? body, getElementById: (id: string) => there.find((element) => element.id === id) ?? null } as unknown as Document
  }

  it('on the same button, else on what stands instead of it; never taken from where the person went', () => {
    const [gone, again, message, other] = [place('save', false), place('save', true), place('done', true), place('field', true)]
    expect(keptFocus(gone, page([again, message]), ['done'])).toBe(again)
    expect(again.focus).toHaveBeenCalledTimes(1)
    expect(keptFocus(gone, page([message]), ['print', 'done'])).toBe(message)
    expect(message.focus).toHaveBeenCalledTimes(1)
    expect(keptFocus(gone, page([again], other), [])).toBeNull()
    expect(keptFocus(again, page([again]), [])).toBe(again)
    expect(again.focus).toHaveBeenCalledTimes(1)
  })
})

describe('the page draws every design case in both languages', () => {
  const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['warehouse-box-labels', 'warehouse-shipments-depth', 'shell']) }, createElement(BoxLabelsView, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))
  const TOP = [...new Set(Object.keys(CATALOGUE.en['warehouse-box-labels']!).map((key) => key.split('.')[0]!))]
  const LEFT_KEY = new RegExp(`(?:^|[\\s>"])(?:${TOP.join('|')})\\.[a-zA-Z]+(?:\\.[a-zA-Z_]+)*`)

  for (const locale of LOCALES) {
    it(`${locale}: no key left on screen`, () => {
      for (const item of designScreen.cases) expect(draw(item.id, locale).match(LEFT_KEY)?.[0] ?? null, item.id).toBeNull()
    })
  }

  it('the chosen part is marked on the label and open in the list, with its name, Make big and Take off', () => {
    const html = draw('sizes')
    expect(html).toContain('class="fw-bxl-tables" data-chosen="true"')
    expect(html).toMatch(/id="fw-bxl-head-SIZES"[^>]*aria-expanded="true"|aria-expanded="true"[^>]*id="fw-bxl-head-SIZES"/)
    for (const word of ['Make big', 'Take off', 'On the label', 'Add to the label', 'Print a test label', 'Logo: Seed Moto', 'Season, typed on each shipment', 'QR code and box code']) expect(html).toContain(word)
  })

  it('the label prints in its own language, whatever the page\'s is', () => {
    expect(draw('italian')).toContain('Consegnare a')
    expect(draw('sizes', 'it')).toContain('Deliver to')
  })

  it('almost everything off: the live label says so to its styles, as the printer decides it; the usual label does not', () => {
    const sheet = (value: typeof form) =>
      renderToStaticMarkup(createElement(LabelPicture, { form: value, picture: pictureOf(value, null, 'Sample'), pictures: {}, signIn: null, chosen: null, label: 'Label', partLabel: (text: string) => text, logoLabel: String, codeLabel: 'Code' }))
    const only = (...keep: string[]) => ({ ...form, logos: [], rows: form.rows.filter((row) => keep.includes(row.id)) })
    for (const few of [only(), only('CARTON_NUMBER', 'QUANTITY'), only('CARTON_NUMBER', 'QUANTITY', 'season')]) expect(sheet(few)).toContain('data-few="true"')
    for (const usual of [form, only('CARTON_NUMBER', 'QUANTITY', 'SHIP_TO'), only('CARTON_NUMBER', 'QUANTITY', 'SIZES')]) expect(sheet(usual)).not.toContain('data-few')
  })

  it('the QR code: the warning before it goes, and what is lost after', () => {
    expect(draw('code')).toContain('Then nobody can scan the box')
    expect(draw('code-off')).toContain('The QR code is off')
    expect(draw('code-off')).not.toContain('fw-bxl-qr')
  })

  it('"Use the label for all customers" stands on an own label only', () => {
    expect(draw('sizes')).toContain('Use the label for all customers')
    for (const id of ['all', 'new', 'read-only']) expect(draw(id), id).not.toContain('Use the label for all customers')
  })

  it('their style code on a kept label says that it prints nothing yet, and is not offered on another', () => {
    expect(draw('their-style')).toContain('this row prints nothing for now')
    expect(draw('sizes')).not.toContain('Their style code')
  })

  it('the open Style row says that its name does not print while Sizes is on', () => {
    expect(draw('style-named')).toContain('The name prints only when Sizes is taken off.')
    expect(draw('sizes')).not.toContain('The name prints only when Sizes is taken off.')
  })

  it('one line says what a stranger reads: the product only where somebody chose it', () => {
    const chosen = 'The name of the product is on it. Every stranger on the way reads which product is in the box.'
    const none = 'The name of the product is not on it. A stranger on the way does not read which product is in the box.'
    expect(draw('sizes')).toContain(chosen)
    expect(draw('first')).toContain(none)
    expect(draw('first')).not.toContain(chosen)
    expect(startForm('en').rows.map((row) => row.id)).not.toContain('STYLE')
  })

  it('an unfinished row is open with the field that has to be filled', () => {
    expect(draw('own-empty')).toContain('id="fw-bxl-field-mine-text"')
    expect(draw('own-empty')).toContain('Write the text')
  })

  it('a line for a screen reader only is never on the page: the design system names the class, this app has its rule', () => {
    const base = readFileSync(new URL('../../../shell/base.css', import.meta.url), 'utf8')
    expect(base).toMatch(/\n\.sr-only \{[^}]*position: absolute;[^}]*clip-path: inset\(50%\);/)
  })

  it('read only: the label and its list, nothing to change', () => {
    const html = draw('read-only')
    expect(html).toContain('On the label')
    expect(html).not.toContain('Add to the label')
    expect(html).not.toContain('Take off')
    expect(html).not.toContain('type="file"')
  })

  it('the seed label stays the approved picture\'s: nine rows and the QR code', () => {
    expect(SEED_ROWS).toHaveLength(9)
    expect(form.showCode).toBe(true)
  })
})
