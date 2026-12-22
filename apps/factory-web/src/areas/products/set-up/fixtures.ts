import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import type { ColourLibraryRow } from '../colours/model'
import { GROUP } from '../options/demo'
import { TYPES } from '../settings/demo'
import { SCALES } from '../sizes/fixtures'
import { ppeOf, SETUP_NS } from './model'
import { SetUpView, type SetUpActions, type SetUpModel } from './view/SetUpView'

/** Made-up lists of Product set-up: the demo factory's sizes, colours, choices and kinds. */
const colour = (index: number, name: string, hex: string | null, uses = 2): ColourLibraryRow => ({
  id: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
  companyId: null,
  code: name.toUpperCase().replace(/ /g, '-'),
  name,
  names: {},
  system: null,
  reference: null,
  family: null,
  hex,
  photo: null,
  use: { materialColours: uses, colourways: uses, brandingSets: 0, inUse: uses > 0 },
  status: 'ACTIVE',
  version: 1,
  updatedAt: '2027-03-01T08:00:00.000Z',
})
const NAMES: readonly (readonly [string, string | null])[] = [['Black', '#111111'], ['White', '#F5F5F5'], ['Racing red', '#C81E1E'], ['Blue', '#1D4ED8'], ['Yellow', '#EAB308'], ['Orange', '#EA580C'], ['Green', '#15803D'], ['Grey', '#6B7280'], ['Silver', '#C0C4CE'], ['Teal', '#0F766E'], ['Gold', '#B8860B'], ['Pink', '#DB2777'], ['Violet', '#7C3AED'], ['Natural', null]]
export const COLOURS = NAMES.map(([name, hex], index) => colour(index, name, hex, index % 5))
const active = <Row extends { readonly status: string }>(rows: readonly Row[]): Row[] => rows.filter((row) => row.status === 'ACTIVE')
export const CHOICES = [GROUP, { ...GROUP, id: '00000000-0000-4000-8000-000000000201', code: 'NAME', name: 'Name on the back', kind: 'FREE_TEXT' as const, styles: [] }]

export const actions = new Proxy({}, { get: () => () => Promise.resolve(true) }) as SetUpActions
export const model = (over: Partial<SetUpModel> = {}): SetUpModel => ({
  prefix: '/w/DEMO',
  can: { sizes: true, colours: true, choices: true, kinds: true },
  sizes: { status: 'ready', value: active(SCALES) },
  colours: { status: 'ready', value: { rows: COLOURS, unused: 3, sets: 4 } },
  choices: { status: 'ready', value: CHOICES },
  kinds: { status: 'ready', value: active(TYPES).map((type, index) => (index === 1 ? { ...type, route: { own: { id: '00000000-0000-4000-8000-000000000301', name: 'Gloves' }, inUse: { id: '00000000-0000-4000-8000-000000000301', name: 'Gloves' } } } : type)) },
  routes: [{ id: '00000000-0000-4000-8000-000000000301', name: 'Gloves' }],
  form: null,
  users: null,
  busy: false,
  problem: null,
  ...over,
})
const nobody = { sizes: false, colours: false, choices: false, kinds: false }

export const designScreen = defineDesignScreen<SetUpModel>({
  screen: 'SCR-049-set-up',
  title: 'Products › Product set-up',
  view: ({ model: page }) => createElement(WithMessages, { namespaces: [SETUP_NS, 'products'] }, createElement(SetUpView, { model: page, actions })),
  cases: [
    { id: 'page', label: 'The four cards', model: model() },
    { id: 'reader', label: 'Who may change nothing', model: model({ can: nobody }) },
    { id: 'colour', label: 'A colour is open', model: model({ form: { kind: 'COLOUR', colour: COLOURS[2]!, name: 'Racing red', hex: '#C81E1E' } }) },
    { id: 'list', label: 'A list of sizes, and who uses it', model: model({ form: { kind: 'LIST', scale: SCALES[0]!, name: SCALES[0]!.name, sizes: '' }, users: { names: [{ id: 'p1', name: 'Demo race suit' }, { id: 'p2', name: 'Demo jacket' }], count: 5 } }) },
    { id: 'new-list', label: 'A new list of sizes', model: model({ form: { kind: 'LIST', scale: null, name: 'Children', sizes: '120, 130 140' } }) },
    { id: 'new-choice', label: 'A new choice', model: model({ form: { kind: 'CHOICE', group: null, name: 'Knee slider', answers: 'plastic, metal', typed: false } }) },
    { id: 'kind', label: 'A kind of product', model: model({ form: { kind: 'KIND', type: active(TYPES)[0]!, name: active(TYPES)[0]!.name, base: active(TYPES)[0]!.productType, scaleId: null, routeId: null, ppe: ppeOf(active(TYPES)[0]!) } }) },
    { id: 'empty', label: 'A new factory: nothing yet', model: model({ sizes: { status: 'ready', value: [] }, colours: { status: 'ready', value: { rows: [], unused: 0, sets: 0 } }, choices: { status: 'ready', value: [] }, kinds: { status: 'ready', value: [] } }) },
    { id: 'reading', label: 'Reading, and one that failed', model: model({ sizes: { status: 'loading' }, colours: { status: 'loading' }, choices: { status: 'error' }, kinds: { status: 'loading' } }) },
  ],
})
