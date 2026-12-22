import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { MarkTemplateRow, ShippingMarkField } from '@nexus/factory-domain/shipping/packaging/rules'
import type { Customer, LabelTemplate } from './api'
import { CODE_PART, formOf, startForm, type BoxLabelsModel } from './model'
import { BoxLabelsView } from './view/BoxLabelsView'

/** Shipping › Box labels (design 2, 2026-12-22; compare.html part 2): the approved picture's own label. Made-up data only (Seed …). */

const uid = (n: number) => `0190f0e2-7612-7000-8000-${String(n).padStart(12, '0')}`
const field = (name: ShippingMarkField, big = false): MarkTemplateRow => ({ id: name, kind: 'FIELD', field: name, on: true, name: null, big })

export const SEED_ROWS: readonly MarkTemplateRow[] = [
  field('CARTON_NUMBER', true),
  field('QUANTITY', true),
  field('SHIP_TO', true),
  field('SIZES'),
  field('STYLE'),
  field('COLOUR'),
  { ...field('CUSTOMER_ORDER'), name: 'PO' } as MarkTemplateRow,
  { id: 'season', kind: 'OWN', on: true, name: 'Season', text: null, perShipment: true, big: false },
  { id: 'care', kind: 'OWN', on: true, name: '', text: 'Keep dry. Max 5 boxes high.', perShipment: false, big: false },
]
const LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 34"><path d="M4 28 L16 6 L28 28 Z"/><text x="36" y="24" font-family="Arial" font-weight="900" font-size="19">SEED MOTO</text></svg>'
export const SEED_LOGO = { fileId: uid(50), name: 'Seed Moto.png' }

export const seedTemplate = (over: Partial<LabelTemplate> = {}): LabelTemplate => ({ id: uid(1), companyId: uid(9), partyId: null, party: null, rows: [...SEED_ROWS], logos: [], showCode: true, language: 'en', active: true, version: 3, ...over })
export const SEED_CUSTOMERS: readonly Customer[] = [
  { id: uid(21), code: 'SEED-C1', legalName: 'Seed Customer One' },
  { id: uid(22), code: 'SEED-C2', legalName: 'Seed Customer Two' },
]
export const SEED_TEMPLATES: readonly LabelTemplate[] = [seedTemplate(), seedTemplate({ id: uid(2), partyId: uid(21), party: { code: 'SEED-C1', legalName: 'Seed Customer One' }, logos: [SEED_LOGO] })]

const ALL = { view: true, manage: true, upload: true, customers: true }
export const seedModel = (over: Partial<BoxLabelsModel> = {}): BoxLabelsModel => ({
  can: ALL,
  templates: { state: 'ready', value: SEED_TEMPLATES },
  customers: { state: 'ready', value: SEED_CUSTOMERS },
  partyId: uid(21),
  form: formOf(SEED_TEMPLATES[1]!),
  chosen: null,
  dirty: false,
  tried: false,
  refused: null,
  busy: null,
  problem: null,
  stale: false,
  pictures: { [SEED_LOGO.fileId]: `data:image/svg+xml;utf8,${encodeURIComponent(LOGO_SVG)}` },
  ourLogo: null,
  signIn: { tenant: 'seed', company: 'SEED-A' },
  chooser: null,
  leaving: null,
  removing: false,
  ...over,
})
const own = (over: Partial<Extract<MarkTemplateRow, { kind: 'OWN' }>>): MarkTemplateRow => ({ id: 'mine', kind: 'OWN', on: true, name: '', text: '', perShipment: false, big: false, ...over })
const form = formOf(SEED_TEMPLATES[1]!)
const many = (['SENDER', 'ORDER_NUMBER', 'SHIPMENT_NUMBER', 'GROSS_WEIGHT', 'NET_WEIGHT', 'DIMENSIONS', 'BATCH', 'ORIGIN'] as const).map((name) => field(name, true))

export const designScreen = defineDesignScreen<BoxLabelsModel>({
  screen: 'SCR-068-box-labels',
  title: 'Shipping › Box labels: the live label, what is on it and what may be added',
  view: BoxLabelsView,
  cases: [
    { id: 'sizes', label: 'The approved picture: a customer’s own label, Sizes chosen on it', model: seedModel({ chosen: 'SIZES' }) },
    { id: 'all', label: 'The label for all customers', model: seedModel({ partyId: null, form: formOf(SEED_TEMPLATES[0]!) }) },
    { id: 'own-typed', label: 'A row of your own, typed on each shipment', model: seedModel({ chosen: 'season', dirty: true }) },
    { id: 'own-empty', label: 'Save pressed with a named row without its text', model: seedModel({ chosen: 'mine', dirty: true, tried: true, form: { ...form, rows: [...form.rows, own({ name: 'Handle with care' })] }, refused: { id: 'mine', field: 'text' }, problem: { key: 'problem.rows' } }) },
    { id: 'logo', label: 'A second logo being added', model: seedModel({ chosen: 'logo:1' }) },
    { id: 'code', label: 'The QR code: what taking it off means', model: seedModel({ chosen: CODE_PART }) },
    { id: 'code-off', label: 'The QR code taken off', model: seedModel({ dirty: true, form: { ...form, showCode: false } }) },
    { id: 'nothing', label: 'No row and no logo: it still prints and saves', model: seedModel({ dirty: true, form: { ...form, rows: [], logos: [] } }) },
    { id: 'many', label: 'More than the label holds', model: seedModel({ dirty: true, form: { ...form, rows: [...form.rows, ...many] } }) },
    { id: 'italian', label: 'A label that prints in Italian', model: seedModel({ dirty: true, form: { ...form, language: 'it' } }) },
    { id: 'first', label: 'Nothing set up yet: what prints today', model: seedModel({ templates: { state: 'ready', value: [] }, partyId: null, form: startForm('en') }) },
    { id: 'new', label: 'A customer’s first own label', model: seedModel({ partyId: uid(22), form: formOf(SEED_TEMPLATES[0]!) }) },
    { id: 'chooser', label: 'Label for a customer…', model: seedModel({ chooser: { partyId: null } }) },
    { id: 'chooser-loading', label: 'Label for a customer…: the customers are being read', model: seedModel({ chooser: { partyId: null }, customers: { state: 'loading' } }) },
    { id: 'chooser-error', label: 'Label for a customer…: they could not be read', model: seedModel({ chooser: { partyId: null }, customers: { state: 'error', problem: { key: 'problem.read.unavailable' } } }) },
    { id: 'chooser-none', label: 'Label for a customer…: none is left', model: seedModel({ chooser: { partyId: null }, customers: { state: 'ready', value: SEED_CUSTOMERS.slice(0, 1) } }) },
    { id: 'style-named', label: 'Style renamed while Sizes is on: its name does not print', model: seedModel({ chosen: 'STYLE', dirty: true, form: { ...form, rows: form.rows.map((row) => (row.id === 'STYLE' ? { ...row, name: 'Model' } : row)) as readonly MarkTemplateRow[] } }) },
    { id: 'leaving', label: 'Another customer picked with unsaved changes', model: seedModel({ dirty: true, leaving: { kind: 'label', partyId: null } }) },
    { id: 'removing', label: 'Use the label for all customers: it asks first', model: seedModel({ removing: true, dirty: true }) },
    { id: 'their-style', label: 'A kept label with their style code: it prints nothing yet', model: seedModel({ chosen: 'CUSTOMER_STYLE', form: { ...form, rows: [...form.rows, field('CUSTOMER_STYLE')] } }) },
    { id: 'moved', label: 'Someone else changed the label meanwhile', model: seedModel({ dirty: true, stale: true, problem: { key: 'problem.moved' } }) },
    { id: 'read-only', label: 'Without shipping.packaging.manage: to look at only', model: seedModel({ can: { ...ALL, manage: false }, chosen: 'SIZES' }) },
    { id: 'no-view', label: 'Without shipping.settings.view', model: seedModel({ can: { view: false, manage: false, upload: false, customers: false }, templates: { state: 'loading' } }) },
    { id: 'loading', label: 'Reading', model: seedModel({ templates: { state: 'loading' } }) },
    { id: 'error', label: 'Could not be read: Try again', model: seedModel({ templates: { state: 'error', problem: { key: 'problem.read.unavailable' } } }) },
  ],
})
