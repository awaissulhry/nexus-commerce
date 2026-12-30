import { createElement, type ReactElement } from 'react'
// ---- B-TH-261: the style's made-up docked thread in every Style studio design case (RecordFrame beside every tab) ----
import { designDockedThread } from '../../../_shared/record-frame/fixtures'
import { StyleRecordView } from '../record/view/StyleRecordView'
import type { ImportJob, Importer, ImportRow } from '../../../admin/import/api'
import { blankDraft, emptyWizard } from '../../../admin/import/model'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { BomLine, BomView, BrandRow, ColourRow, CostDiffView, CostSheetView, DuplicatedView, DuplicateOfferView, MaterialView, ProductRow, RouteSummaryStep, RoutingView, ScaleRow, StyleComplianceView, StyleOrders, StyleTypeChanges, StyleView, WorkshopRow } from '../api'
import type { SheetImport } from '../import/sheet-import'
import type { Grains, StyleAbilities } from '../model'
import type { StyleRecordViewModel } from '../record/record-model'

/**
 * Made-up data for the Styles design cases (PLAN §3.1): an invented factory, jacket, colours, materials, operations,
 * certificate and people — never a real business record. Every figure is worked out by hand in the comments where a
 * screen adds them up. This file only exports builders (no screen of its own): the SCR-040 … SCR-045 fixtures use it.
 */

export const PREFIX = '/w/DEMO'
export const COMPANY_ID = '0190f0e2-1111-7000-8000-000000000001'
export const STYLE_ID = '0190f0e2-7777-7000-8000-000000000101'
const SCALE_ID = '0190f0e2-7777-7000-8000-000000000201'
const LETTERS_ID = '0190f0e2-7777-7000-8000-000000000202'
const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 9, day, hour, minute)).toISOString()
const uid = (block: string, n: number) => `0190f0e2-${block}-7000-8000-${String(n).padStart(12, '0')}`

// ---- who is looking -----------------------------------------------------------------------------------------------------

const NONE: StyleAbilities = {
  view: false,
  manage: false,
  bomView: false,
  bomManage: false,
  release: false,
  routingView: false,
  routingManage: false,
  costView: false,
  complianceView: false,
  complianceTab: false,
  certificates: false,
  declarations: false,
  labels: false,
  materials: false,
  brands: false,
  thread: false,
  workshops: false,
  imports: false,
  importsApply: false,
  prices: false,
  tellCompliance: false,
  draftsEdit: false,
}

/** The Owner (every right, every grain), a product / technical office person (makes the style, sees cost), the production
 * manager (makes BOM and routing, no money), sales (reads the style and the cost structure, no cost figures). */
export const CAN: Record<'owner' | 'product' | 'production' | 'sales' | 'viewer' | 'designer', StyleAbilities> = {
  owner: { view: true, manage: true, bomView: true, bomManage: true, release: true, routingView: true, routingManage: true, costView: true, complianceView: true, complianceTab: true, certificates: true, declarations: true, labels: true, materials: true, brands: true, thread: true, workshops: true, imports: true, importsApply: true, prices: true, tellCompliance: true, draftsEdit: true, materialsManage: true, materialsCost: true /* owr-s4-6 (C6) */, ceCheck: true /* owr-s5-f5 (row 8) */ },
  product: { view: true, manage: true, bomView: true, bomManage: true, release: true, routingView: true, routingManage: true, costView: true, complianceView: true, complianceTab: true, certificates: false, declarations: false, labels: false, materials: true, brands: true, thread: true, workshops: true, imports: false, importsApply: false, prices: false, tellCompliance: true, draftsEdit: false },
  // The production manager's template (factory-domain roles): imports yes, the parties list no (no workshop picker).
  production: { ...NONE, view: true, manage: true, bomView: true, bomManage: true, release: true, routingView: true, routingManage: true, costView: true, complianceView: true, complianceTab: true, materials: true, thread: true, imports: true, importsApply: true, tellCompliance: true },
  // owb-b-f1d: Sales reads the product's Compliance tab (product.compliance.view), never the Compliance area.
  sales: { ...NONE, view: true, costView: true, complianceTab: true, materials: true, brands: true, thread: true, prices: true },
  viewer: { ...NONE, view: true, bomView: true, routingView: true, complianceView: true, complianceTab: true, materials: true, thread: true },
  // owb-pd4 (S4 settle 6): the designer's template — reads the product and its BOM, changes a DRAFT (product.drafts.edit); no route, no cost.
  designer: { ...NONE, view: true, bomView: true, thread: true, draftsEdit: true, ordersAll: false /* owr-s4-14b (W80): only the orders she is on */ },
}

export const GRAINS: Record<'owner' | 'product' | 'production' | 'sales' | 'designer', Grains> = {
  owner: { cost: true, price: true, margin: true },
  product: { cost: true, price: false, margin: false },
  production: { cost: false, price: false, margin: false },
  sales: { cost: false, price: true, margin: true },
  // owb-pd4: the designer sees no money (no grain).
  designer: { cost: false, price: false, margin: false },
}

// ---- libraries ----------------------------------------------------------------------------------------------------------

export const SIZES = ['46', '48', '50', '52', '54', '56', '58']

export const SCALES: ScaleRow[] = [
  { id: SCALE_ID, companyId: null, code: 'EU-46-58', name: 'Giacche EU 46–58 (demo)', codes: ['44', ...SIZES, '60'], styleCount: 4, status: 'ACTIVE', version: 3, updatedAt: at(2, 9) },
  { id: LETTERS_ID, companyId: null, code: 'LETTERE', name: 'Lettere XS–3XL (demo)', codes: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'], styleCount: 2, status: 'ACTIVE', version: 1, updatedAt: at(2, 9) },
]

const colour = (n: number, code: string, name: string, hex: string): ColourRow => ({ id: uid('5555', n), companyId: null, code, name, hex, status: 'ACTIVE' })
export const COLOURS: ColourRow[] = [colour(1, 'NERO', 'Nero', '#1C1C1E'), colour(2, 'ANTR', 'Antracite', '#4A4D52'), colour(3, 'ROSSO', 'Rosso corsa', '#B3261E'), colour(4, 'SABB', 'Sabbia', '#C8B48A')]

export const BRANDS: BrandRow[] = [{ id: uid('6666', 1), code: 'BR-DEMO', legalName: 'Marchio Esempio S.r.l.', tradeName: 'Esempio Moto' }]

/** Made-up workshops (subcontractors): one of the company, one of every company, one of another company. */
export const WORKSHOPS: WorkshopRow[] = [
  { id: uid('6667', 1), companyId: COMPANY_ID, code: 'TERZ-DEMO-01', legalName: 'Laboratorio Cuciture Demo S.n.c.', tradeName: 'Cuciture Demo' },
  { id: uid('6667', 2), companyId: null, code: 'TERZ-DEMO-02', legalName: 'Ricami Esempio S.r.l.', tradeName: null },
  { id: uid('6667', 3), companyId: '0190f0e2-1111-7000-8000-000000000002', code: 'TERZ-ALTRO-01', legalName: 'Officina Altrove S.r.l.', tradeName: null },
]

// ---- the style --------------------------------------------------------------------------------------------------------

const CW = { BLK: uid('7777', 11), ANT: uid('7777', 12), RED: uid('7777', 13), SND: uid('7777', 14) }
export const COLOURWAY_IDS = CW
export const REV = { r1: uid('7777', 21), r2: uid('7777', 22), r3: uid('7777', 23) }

type Revision = StyleView['revisions'][number]
const revision = (id: string, n: number, status: Revision['status'], extra: Partial<Revision> = {}): Revision => ({
  id,
  revision: n,
  status,
  changeNote: null,
  labelTemplateId: null,
  releasedAt: null,
  releasedById: null,
  version: 3,
  createdAt: at(1 + n * 3, 9),
  createdById: uid('3333', 1),
  updatedAt: at(1 + n * 3, 16),
  ...extra,
})

export const REVISIONS: Revision[] = [
  revision(REV.r3, 3, 'DRAFT', { changeNote: 'Ginocchiere e gomitiere livello 2; cerniera a contrasto.', version: 7 }),
  revision(REV.r2, 2, 'RELEASED', { releasedAt: at(12, 15), releasedById: uid('3333', 1), labelTemplateId: uid('8888', 1), changeNote: 'Membrana impermeabile in tutto il busto.' }),
  revision(REV.r1, 1, 'OBSOLETE', { releasedAt: at(5, 11), releasedById: uid('3333', 1) }),
]

interface StyleOptions {
  /** False: nobody said yet if it protects its rider. */
  protectionSaid?: boolean
  unsureNo?: boolean
  status?: StyleView['status']
  /** Cells left without a SKU (`BLK:58`). */
  missing?: string[]
  /** Cells switched off. */
  off?: string[]
  revisions?: Revision[]
  ppe?: Pick<StyleView, 'ppeCategory' | 'ppeStandard' | 'ppeClass'>
  extraColourway?: boolean
}

const COLOURWAYS: Array<{ key: keyof typeof CW; code: string; name: string; colour: ColourRow; description: string | null; status: 'ACTIVE' | 'ARCHIVED' }> = [
  { key: 'BLK', code: 'NERO', name: 'Nero', colour: COLOURS[0]!, description: 'Cuciture tono su tono, logo riflettente sul retro.', status: 'ACTIVE' },
  { key: 'ANT', code: 'ANTR', name: 'Antracite', colour: COLOURS[1]!, description: 'Pannelli spalla neri.', status: 'ACTIVE' },
  { key: 'RED', code: 'ROSSO', name: 'Rosso corsa', colour: COLOURS[2]!, description: 'Fianchi neri, cerniera nera.', status: 'ACTIVE' },
  { key: 'SND', code: 'SABB', name: 'Sabbia', colour: COLOURS[3]!, description: null, status: 'ARCHIVED' },
]

export function demoStyle(options: StyleOptions = {}): StyleView {
  const missing = new Set(options.missing ?? [])
  const off = new Set(options.off ?? ['ANTR:58'])
  const colourways = COLOURWAYS.filter((entry) => entry.key !== 'SND' || options.extraColourway !== false)
  const skuId = (code: string, size: string) => `0190f0e2-9${String(colourways.findIndex((entry) => entry.code === code)).padStart(3, '0')}-7000-8000-0000000000${size}`
  const skus: StyleView['skus'] = []
  for (const entry of colourways) {
    for (const size of SIZES) {
      const key = `${entry.code}:${size}`
      if (missing.has(key)) continue
      skus.push({
        id: skuId(entry.code, size),
        colourwayId: CW[entry.key],
        colourwayCode: entry.code,
        size,
        sku: `DEMO-JKT-01-${entry.code}-${size}`,
        gtin: entry.key === 'BLK' && size === '52' ? '8000000000017' : null,
        status: entry.status === 'ARCHIVED' || off.has(key) ? 'ARCHIVED' : 'ACTIVE',
        version: 2,
        offered: entry.status === 'ACTIVE',
        createdAt: at(4, 10),
        updatedAt: at(9, 10),
      })
    }
  }
  const active = skus.filter((sku) => sku.status === 'ACTIVE')
  const revisions = options.revisions ?? REVISIONS
  const ppe = options.ppe ?? { ppeCategory: 'CATEGORY_II' as const, ppeStandard: 'EN 17092-4:2020', ppeClass: 'A' }
  const missingCount = colourways.filter((entry) => entry.status === 'ACTIVE').reduce((sum, entry) => sum + SIZES.filter((size) => missing.has(`${entry.code}:${size}`)).length, 0)
  return {
    id: STYLE_ID,
    companyId: COMPANY_ID,
    code: 'DEMO-JKT-01',
    name: 'Giacca Touring Demo',
    nameI18n: null,
    // owb-pd4 (pd1: every style answer carries it): How it is made — departments, never a minute.
    routeSummary: DEMO_ROUTE,
    productType: 'JACKET',
    season: 'FW27',
    brand: null,
    sizeScale: { id: SCALE_ID, code: 'EU-46-58', name: 'Giacche EU 46–58 (demo)' },
    sizes: [...SIZES],
    baseSize: '52',
    ...ppe,
    protectionSaid: options.protectionSaid ?? true,
    ...(options.unsureNo ? { unsureNo: true as const } : {}),
    mtmAllowed: false,
    hsCode: '42031000',
    originCountry: 'IT',
    netMassKg: '1.85',
    gender: 'UNISEX',
    copiedFrom: null,
    status: options.status ?? 'ACTIVE',
    version: 9,
    updatedAt: at(28, 16, 40),
    colourwayCount: colourways.filter((entry) => entry.status === 'ACTIVE').length,
    skuCount: active.length,
    revisionState: revisions.some((entry) => entry.status === 'RELEASED') ? 'RELEASED' : revisions.some((entry) => entry.status === 'DRAFT') ? 'DRAFT' : 'NONE',
    releasedRevision: revisions.find((entry) => entry.status === 'RELEASED')?.revision ?? null,
    draftRevision: revisions.find((entry) => entry.status === 'DRAFT')?.revision ?? null,
    completeness: { colourways: true, sizeRange: true, baseSize: true, skus: active.length > 0, releasedRevision: revisions.some((entry) => entry.status === 'RELEASED') },
    description: 'Giacca da turismo in pelle bovina 1,2 mm con membrana impermeabile e protezioni EN 1621-1 a spalle e gomiti.',
    measurementTemplate: null,
    tracking: ppe.ppeCategory === 'NOT_PPE' ? 'NONE' : 'LOT',
    garmentTracking: 'BATCH',
    range: SIZES.map((size, index) => ({
      code: size,
      label: size === '52' ? '52 (L)' : null,
      status: 'ACTIVE' as const,
      bodyMeasures: {
        torace: { min: String(90 + index * 4), max: String(93 + index * 4), unit: 'cm' as const },
        altezza: { min: String(170 + index * 2), max: String(176 + index * 2), unit: 'cm' as const },
      },
    })),
    colourways: colourways.map((entry) => ({
      id: CW[entry.key],
      code: entry.code,
      name: entry.name,
      colour: { id: entry.colour.id, code: entry.colour.code, name: entry.colour.name, hex: entry.colour.hex },
      description: entry.description,
      status: entry.status,
      version: 2,
      offeredSizes: entry.status === 'ACTIVE' ? SIZES.filter((size) => !off.has(`${entry.code}:${size}`) && !missing.has(`${entry.code}:${size}`)) : [],
      inUse: entry.key !== 'SND',
      createdAt: at(3, 10),
      updatedAt: at(9, 10),
    })),
    matrix: {
      sizes: SIZES.map((size) => ({ code: size, label: size === '52' ? '52 (L)' : size })),
      rows: colourways.map((entry) => ({
        colourwayId: CW[entry.key],
        code: entry.code,
        name: entry.name,
        status: entry.status,
        cells: SIZES.map((size) => {
          const sku = skus.find((row) => row.colourwayCode === entry.code && row.size === size)
          return { size, offered: entry.status === 'ACTIVE', sku: sku ? { id: sku.id, sku: sku.sku, gtin: sku.gtin, status: sku.status, version: sku.version } : null }
        }),
      })),
      generated: skus.length > 0,
      missing: missingCount,
    },
    skus,
    revisions,
    warnings: [
      ...(missingCount > 0 ? [{ code: 'SKUS_MISSING' as const, message: 'x' }] : []),
      ...(ppe.ppeCategory !== 'NOT_PPE' && !ppe.ppeStandard ? [{ code: 'NO_PPE_STANDARD' as const, message: 'x' }] : []),
    ],
    createdAt: at(3, 9),
    createdById: uid('3333', 1),
  }
}

/** A brand-new style: revision 1 empty, no colourway, no range yet. */
export function newStyle(): StyleView {
  const base = demoStyle({ revisions: [revision(REV.r1, 1, 'DRAFT', { version: 1 })] })
  return {
    ...base,
    code: 'DEMO-PNT-02',
    name: 'Pantalone Estivo Demo',
    productType: 'TROUSERS',
    status: 'DRAFT',
    sizes: [],
    baseSize: null,
    range: [],
    colourways: [],
    skus: [],
    skuCount: 0,
    colourwayCount: 0,
    matrix: { sizes: [], rows: [], generated: false, missing: 0 },
    revisionState: 'DRAFT',
    releasedRevision: null,
    draftRevision: 1,
    completeness: { colourways: false, sizeRange: false, baseSize: false, skus: false, releasedRevision: false },
    ppeStandard: null,
    ppeClass: null,
    description: null,
    warnings: [
      { code: 'NO_SIZE_RANGE', message: 'x' },
      { code: 'NO_COLOURWAY', message: 'x' },
      { code: 'NO_PPE_STANDARD', message: 'x' },
    ],
  }
}

// ---- the list rows ----------------------------------------------------------------------------------------------------

const row = (n: number, code: string, name: string, extra: Partial<ProductRow>): ProductRow => ({
  id: uid('7777', 300 + n),
  companyId: COMPANY_ID,
  code,
  name,
  nameI18n: null,
  productType: 'JACKET',
  season: 'FW27',
  brand: null,
  sizeScale: { id: SCALE_ID, code: 'EU-46-58', name: 'Giacche EU 46–58 (demo)' },
  sizes: SIZES,
  baseSize: '52',
  ppeCategory: 'CATEGORY_II',
  protectionSaid: true,
  ppeStandard: 'EN 17092-4:2020',
  ppeClass: 'A',
  mtmAllowed: false,
  hsCode: null,
  originCountry: null,
  netMassKg: null,
  gender: null,
  thumbnail: null,
  coverage: null,
  status: 'ACTIVE',
  version: 4,
  updatedAt: at(20 + (n % 8), 10 + (n % 6)),
  colourwayCount: 3,
  skuCount: 20,
  revisionState: 'RELEASED',
  releasedRevision: 2,
  draftRevision: null,
  completeness: { colourways: true, sizeRange: true, baseSize: true, skus: true, releasedRevision: true },
  // owb-pd4 (pd1 shape): the list row's extras — made up.
  typeName: null,
  family: extra.brand ? 'FOR_CUSTOMER' : 'OUR_RANGE',
  orders: n % 4, // owr-s5-f5a (row 7)
  agreedRange: asMoney('price', n % 3 === 0 ? null : { low: String(240 + n * 10), high: String(300 + n * 15), count: 1 + (n % 3), currency: 'EUR' as const }),
  marginPct: asMoney('margin', n % 3 === 0 ? null : String(30 + n)),
  marginFrom: asMoney('margin', n % 3 === 0 ? null : n % 2 === 0 ? ('KIND' as const) : ('KEPT' as const)),
  ...extra,
})

export const ROWS: ProductRow[] = [
  { ...row(1, 'DEMO-JKT-01', 'Giacca Touring Demo', { releasedRevision: 2, draftRevision: 3 }), id: STYLE_ID },
  row(2, 'DEMO-JKT-02', 'Giacca Racing Demo', { ppeStandard: 'EN 17092-2:2020', ppeClass: 'AAA', skuCount: 14, colourwayCount: 2 }),
  row(3, 'DEMO-JKT-03', 'Giubbotto Urban Demo', { ppeStandard: 'EN 17092-5:2020', ppeClass: 'B', season: 'SS28', releasedRevision: 1, brand: { id: BRANDS[0]!.id, code: 'BR-DEMO', name: 'Esempio Moto' } }),
  row(4, 'DEMO-PNT-01', 'Pantalone Touring Demo', { productType: 'TROUSERS', ppeStandard: 'EN 17092-4:2020', ppeClass: 'A', skuCount: 12, colourwayCount: 2 }),
  row(5, 'DEMO-PNT-02', 'Pantalone Estivo Demo', {
    productType: 'TROUSERS',
    status: 'DRAFT',
    revisionState: 'DRAFT',
    releasedRevision: null,
    draftRevision: 1,
    sizes: [],
    baseSize: null,
    skuCount: 0,
    colourwayCount: 0,
    ppeStandard: null,
    ppeClass: null,
    completeness: { colourways: false, sizeRange: false, baseSize: false, skus: false, releasedRevision: false },
  }),
  row(6, 'DEMO-GLV-01', 'Guanto Sport Demo', { productType: 'GLOVES', ppeStandard: 'EN 13594:2015', ppeClass: '1KP', sizes: ['S', 'M', 'L', 'XL'], baseSize: 'L', sizeScale: { id: LETTERS_ID, code: 'LETTERE', name: 'Lettere XS–3XL (demo)' }, skuCount: 8, colourwayCount: 2 }),
  row(7, 'DEMO-SUT-01', 'Tuta Pista Demo', { productType: 'SUIT', ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-2:2020', ppeClass: 'AAA', status: 'DRAFT', revisionState: 'DRAFT', releasedRevision: null, draftRevision: 2, completeness: { colourways: true, sizeRange: true, baseSize: true, skus: true, releasedRevision: false } }),
  row(8, 'DEMO-VST-01', 'Gilet Alta Visibilità Demo', { productType: 'VEST', ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null, season: 'SS28', skuCount: 6, colourwayCount: 1 }),
  row(9, 'DEMO-JKT-90', 'Giacca Vintage Demo', { status: 'ARCHIVED', season: 'FW24', releasedRevision: 4 }),
]

// ---- the BOM of revision 3 ----------------------------------------------------------------------------------------------

type Uom = BomLine['uom']
interface LineSpec {
  n: number
  code: string
  name: string
  kind: BomLine['item']['kind']
  baseUom: Uom
  uom?: Uom
  placement: string
  qty: string
  wastagePct: string
  bySize?: Record<string, string | null>
  colours?: Record<string, string | null>
  oneColour?: string
  colourway?: keyof typeof CW
  note?: string
  /** B-W2b-88: the routing step that uses it (seq, code, name of demoRouting's). */
  step?: { seq: number; code: string; name: string }
  /** owr-buildc-ce: a certificate covers it as a part (the line's certifiedPart; made-up). */
  certified?: boolean
}

const itemColour = (lineN: number, code: string) => ({ id: uid('4444', 100 + lineN * 10 + ['NERO', 'ANTR', 'ROSSO'].indexOf(code) + 1), code, name: code === 'NERO' ? 'Nero' : code === 'ANTR' ? 'Antracite' : code === 'ROSSO' ? 'Rosso' : code, status: 'ACTIVE' as const })
const grossOf = (qty: string, pct: string) => (Number(qty) * (1 + Number(pct) / 100)).toFixed(4).replace(/\.?0+$/, '')

function line(spec: LineSpec): BomLine {
  const sizeDependent = !!spec.bySize
  const colourDependent = !!spec.colours
  return {
    id: uid('4444', spec.n),
    seq: spec.n * 10,
    item: { id: uid('4400', spec.n), code: spec.code, name: spec.name, kind: spec.kind, status: 'ACTIVE', baseUom: spec.baseUom },
    placement: spec.placement,
    qty: spec.qty,
    uom: spec.uom ?? spec.baseUom,
    wastagePct: spec.wastagePct,
    sizeDependent,
    colourDependent,
    itemColour: spec.oneColour ? itemColour(spec.n, spec.oneColour) : null,
    colourway: spec.colourway ? { id: CW[spec.colourway], code: spec.colourway === 'RED' ? 'ROSSO' : spec.colourway, name: 'Rosso corsa' } : null,
    supplier: null,
    note: spec.note ?? null,
    routingStep: spec.step ?? null,
    sizes: sizeDependent ? SIZES.flatMap((size) => (spec.bySize![size] === null || spec.bySize![size] === undefined ? [] : [{ size, qty: spec.bySize![size]! }])) : [],
    colours: colourDependent
      ? (['BLK', 'ANT', 'RED'] as const).flatMap((key) => {
          const code = spec.colours![key]
          return code ? [{ colourwayId: CW[key], itemColour: itemColour(spec.n, code) }] : []
        })
      : [],
    bySize: SIZES.map((size) => {
      const qty = sizeDependent ? (spec.bySize![size] ?? null) : spec.qty
      return { size, qty, gross: qty === null ? null : grossOf(qty, spec.wastagePct), base: qty === null ? null : grossOf(qty, spec.wastagePct) }
    }),
    certifiedPart: spec.certified === true,
    version: 2,
    createdAt: at(15, 10),
    updatedAt: at(27, 11),
  }
}

/** Leather by size (ft² per garment, base size 52 = 7.4 ft²): +0.35 ft² a size up, the 58 left blank in the draft. */
const LEATHER: Record<string, string | null> = { '46': '6.35', '48': '6.70', '50': '7.05', '52': '7.40', '54': '7.75', '56': '8.10', '58': null }

/** B-W2b-88: the protectors go in at Op 70, the zip at Op 50 (demoRouting's steps). */
const TIED: Record<number, { seq: number; code: string; name: string }> = {
  4: { seq: 70, code: 'ASS-PROT', name: 'Inserimento protezioni' },
  5: { seq: 70, code: 'ASS-PROT', name: 'Inserimento protezioni' },
  6: { seq: 50, code: 'CUC-ZIP', name: 'Applicazione cerniera' },
}

export function demoLines(complete = false, tied = false): BomLine[] {
  const lines = [
    line({ n: 1, code: 'PEL-BOV-12', name: 'Pelle bovina 1,1–1,3 mm (demo)', kind: 'LEATHER', baseUom: 'FT2', placement: 'Busto e maniche', qty: '7.4', wastagePct: '18', bySize: complete ? { ...LEATHER, '58': '8.45' } : LEATHER, colours: { BLK: 'NERO', ANT: 'ANTR', RED: 'ROSSO' } }),
    line({ n: 2, code: 'FOD-MESH', name: 'Fodera rete traspirante (demo)', kind: 'LINING', baseUom: 'M', placement: 'Fodera', qty: '1.6', wastagePct: '5', oneColour: 'NERO' }),
    line({ n: 3, code: 'MEM-WP-3L', name: 'Membrana impermeabile 3 strati (demo)', kind: 'MEMBRANE', baseUom: 'M', placement: 'Busto', qty: '1.4', wastagePct: '8' }),
    line({ n: 4, code: 'PROT-SPAL-L2', name: 'Protezione spalla EN 1621-1 liv. 2 (demo)', kind: 'PROTECTOR', baseUom: 'PCS', placement: 'Tasche spalle', qty: '2', wastagePct: '0', certified: true }),
    line({ n: 5, code: 'PROT-GOM-L2', name: 'Protezione gomito EN 1621-1 liv. 2 (demo)', kind: 'PROTECTOR', baseUom: 'PCS', placement: 'Tasche gomiti', qty: '2', wastagePct: '0', certified: true }),
    line({ n: 6, code: 'ZIP-DIV-8', name: 'Cerniera divisibile n. 8 (demo)', kind: 'TRIM', baseUom: 'PCS', placement: 'Chiusura frontale', qty: '1', wastagePct: '0', colours: complete ? { BLK: 'NERO', ANT: 'NERO', RED: 'NERO' } : { BLK: 'NERO', ANT: null, RED: 'NERO' } }),
    line({ n: 7, code: 'FILO-40', name: 'Filo poliestere n. 40 (demo)', kind: 'THREAD', baseUom: 'M', placement: 'Cuciture', qty: '180', wastagePct: '10', colours: { BLK: 'NERO', ANT: 'ANTR', RED: 'ROSSO' } }),
    line({ n: 8, code: 'ETI-CURA', name: 'Etichetta composizione e cura (demo)', kind: 'LABEL', baseUom: 'PCS', placement: 'Fodera interna', qty: '1', wastagePct: '0' }),
  ]
  return tied ? lines.map((entry, index) => ({ ...entry, routingStep: TIED[index + 1] ?? null })) : lines
}

const STYLE_REF = { id: STYLE_ID, code: 'DEMO-JKT-01', name: 'Giacca Touring Demo', companyId: COMPANY_ID }

export function demoBom(options: { revision?: Revision; complete?: boolean; empty?: boolean; tied?: boolean } = {}): BomView {
  const rev = options.revision ?? REVISIONS[0]!
  const lines = options.empty ? [] : demoLines(options.complete || rev.status !== 'DRAFT', options.tied)
  const draft = rev.status === 'DRAFT' && !options.complete && !options.empty
  const issues: BomView['issues'] = options.empty
    ? [
        { code: 'NO_LINES', lineId: null, size: null, colourwayId: null, stepId: null, message: 'x' },
        { code: 'NO_STEPS', lineId: null, size: null, colourwayId: null, stepId: null, message: 'x' },
      ]
    : draft
      ? [
          { code: 'SIZE_QUANTITY_MISSING', lineId: uid('4444', 1), size: '58', colourwayId: null, stepId: null, message: 'x' },
          { code: 'COLOUR_MISSING', lineId: uid('4444', 6), size: null, colourwayId: CW.ANT, stepId: null, message: 'x' },
        ]
      : []
  return {
    revision: { id: rev.id, styleId: STYLE_ID, revision: rev.revision, status: rev.status, changeNote: rev.changeNote, plannedHideYieldPct: rev.status === 'DRAFT' ? '82' : '80', labelTemplateId: rev.labelTemplateId, releasedAt: rev.releasedAt, releasedById: rev.releasedById, version: rev.version, createdAt: rev.createdAt, updatedAt: rev.updatedAt },
    style: { ...STYLE_REF, status: 'ACTIVE', baseSize: '52' },
    sizes: SIZES.map((size) => ({ code: size, label: size })),
    colourways: [
      { id: CW.BLK, code: 'NERO', name: 'Nero', status: 'ACTIVE' },
      { id: CW.ANT, code: 'ANTR', name: 'Antracite', status: 'ACTIVE' },
      { id: CW.RED, code: 'ROSSO', name: 'Rosso corsa', status: 'ACTIVE' },
    ],
    lines,
    requirements: [],
    issues,
    warnings: [],
    releasable: rev.status === 'DRAFT' && issues.length === 0,
  }
}

// ---- the routing of revision 3 (standard minutes per garment; total 96.5 = 12.5 + 64 + 9 + 6 + 5) ---------------------------

const OPS: Array<[string, string, RoutingView['steps'][number]['workCentreKind'], string, string | null, string | null, boolean]> = [
  // code, name, kind, minutes, machine, skill, scanned
  ['TAG-PEL', 'Taglio pelle', 'CUTTING', '9.5', 'Tavolo taglio', 'Tagliatore', true],
  ['TAG-FOD', 'Taglio fodera e membrana', 'CUTTING', '3', 'Taglio automatico', null, false],
  ['CUC-SPA', 'Cucitura spalle e fianchi', 'SEWING', '14', 'Piana 1 ago', 'Cucitrice', false],
  ['CUC-MAN', 'Montaggio maniche', 'SEWING', '18.5', 'Colonna', 'Cucitrice esperta', true],
  ['CUC-ZIP', 'Applicazione cerniera', 'SEWING', '9.5', 'Piana 2 aghi', 'Cucitrice', false],
  ['CUC-FOD', 'Cucitura fodera e membrana', 'SEWING', '22', 'Piana 1 ago', 'Cucitrice', true],
  ['ASS-PROT', 'Inserimento protezioni', 'ASSEMBLY', '9', null, null, false],
  ['FIN-STI', 'Rifinitura e stiro', 'FINISHING', '6', 'Pressa', null, false],
  ['CQ-FIN', 'Controllo finale', 'INSPECTION', '5', null, 'Ispettore', true],
]

/**
 * B-W2b-88 `parallel`: 'together' puts Op 40 (sleeves) and Op 50 (zip) side by side in group 1; 'split' puts Op 40 and
 * Op 60 in group 1 with Op 50 between them (the release check refuses it).
 */
const PARALLEL: Record<'together' | 'split', Record<string, number>> = { together: { 'CUC-MAN': 1, 'CUC-ZIP': 1 }, split: { 'CUC-MAN': 1, 'CUC-FOD': 1 } }

export function demoRouting(options: { revision?: Revision; differs?: boolean; empty?: boolean; parallel?: 'together' | 'split' } = {}): RoutingView {
  const rev = options.revision ?? REVISIONS[0]!
  const steps = options.empty
    ? []
    : OPS.map(([code, name, kind, minutes, machine, skill, scanned], index) => ({
        id: uid('2222', index + 1),
        seq: (index + 1) * 10,
        operation: { id: uid('2200', index + 1), code, name, status: 'ACTIVE' as const, machineType: machine, skill, standardMinutes: options.differs && code === 'CUC-MAN' ? '17' : minutes },
        code,
        name,
        nameI18n: null,
        workCentreKind: kind,
        standardMinutes: minutes,
        differsFromLibrary: !!options.differs && code === 'CUC-MAN',
        scanRequired: scanned,
        final: code === 'CQ-FIN',
        instructions: code === 'CUC-MAN' ? 'Ago 110, punto 3,5 mm; fermare a 1 cm dal fondo.' : null,
        parallelGroup: options.parallel ? (PARALLEL[options.parallel][code] ?? null) : null,
        subcontract: null,
        // owb-pd8 (pd2 2.2): the step's department — the kind's (production/departments/kinds departmentOfKind), as an old step reads.
        department: { id: uid('6666', KIND_DEPARTMENT[kind]), number: KIND_DEPARTMENT[kind] },
        version: 1,
        createdAt: at(16, 9),
        updatedAt: at(27, 9),
      }))
  const byKind = new Map<string, { minutes: number; steps: number }>()
  for (const step of steps) {
    const entry = byKind.get(step.workCentreKind) ?? { minutes: 0, steps: 0 }
    entry.minutes += Number(step.standardMinutes)
    entry.steps += 1
    byKind.set(step.workCentreKind, entry)
  }
  const total = steps.reduce((sum, step) => sum + Number(step.standardMinutes), 0)
  return {
    revision: demoBom({ revision: rev }).revision,
    style: { ...STYLE_REF, status: 'ACTIVE' },
    sizes: SIZES.map((size) => ({ code: size, label: size })),
    steps,
    minutes: {
      perGarment: String(total),
      byKind: [...byKind.entries()].map(([workCentreKind, entry]) => ({ workCentreKind: workCentreKind as RoutingView['steps'][number]['workCentreKind'], minutes: String(entry.minutes), steps: entry.steps })),
      bySize: SIZES.map((size) => ({ size, minutes: String(total) })),
      steps: steps.length,
      scanPoints: steps.filter((step) => step.scanRequired).length,
      subcontracted: 0,
    },
    finalStepId: steps.find((step) => step.final)?.id ?? null,
    issues: options.empty ? [{ code: 'NO_STEPS', stepId: null, message: 'x' }] : options.parallel === 'split' ? [{ code: 'PARALLEL_GROUP_SPLIT', stepId: uid('2222', 4), message: 'x' }] : [],
    warnings: [],
    editable: rev.status === 'DRAFT',
    // owb-pd8 (pd2 2.2, 2.3): the route rules on these steps (no Packing step: the last is not Packing; none: too few) and the
    // revision's model and customer routes (none in this made-up revision).
    rules: { errors: steps.length < 2 ? ['TOO_FEW' as const] : ['LAST_NOT_PACKING' as const], warnings: [] },
    routes: [],
  }
}

/** owb-pd8: the department number of each kind of the made-up steps (production/departments/kinds departmentOfKind; seed numbers). */
const KIND_DEPARTMENT: Record<RoutingView['steps'][number]['workCentreKind'], number> = { CUTTING: 2, SEWING: 4, ASSEMBLY: 9, FINISHING: 3, INSPECTION: 5, PACKING: 6, SUBCONTRACT: 4 }

// ---- compliance of the style (certificate DEMO-0001 covers 46–56 in every colourway; 58 is not covered) ------------------

const CERT = { id: uid('1212', 1), number: 'CERT-DEMO-0001', standard: 'EN 17092-4:2020', ppeClass: 'A', notifiedBodyNumber: '0000', validFrom: '2025-03-01', validTo: '2026-12-15', status: 'VALID' as const }

/**
 * W2a (B-W2a-66): what the revision in view changes against the type CERT-DEMO-0001 approved. `draft`: revision 3 (a
 * draft) changes the lining and the elbow protector against revision 2, found now; `released`: revision 2 was released
 * with a lighter leather, its review waits for the notified body (the class label held); `none`: nothing relevant.
 */
export function demoTypeChanges(kind: 'draft' | 'released' | 'none'): StyleTypeChanges {
  const certificate = { id: CERT.id, number: CERT.number, standard: CERT.standard, status: 'VALID', notifiedBodyName: 'Organismo Notificato Demo', notifiedBodyNumber: '0000' }
  const r = (id: string, revision: number, status: string) => ({ id, revision, status })
  if (kind === 'none') return { styleId: STYLE_ID, revision: r(REV.r3, 3, 'DRAFT'), certificates: [{ certificate, comparedRevision: r(REV.r2, 2, 'RELEASED'), changes: [], reviews: [], labelHeld: false }] }
  if (kind === 'released')
    return {
      styleId: STYLE_ID,
      revision: r(REV.r2, 2, 'RELEASED'),
      certificates: [
        {
          certificate,
          comparedRevision: r(REV.r1, 1, 'OBSOLETE'),
          changes: [
            { kind: 'OUTER_LEATHER', what: 'Outer leather', before: 'DEMO-PEL-100 Vacchetta pieno fiore 1.2–1.4 mm', after: 'DEMO-PEL-120 Vacchetta 1–1.2 mm', bomLineId: uid('6262', 1) },
            { kind: 'THICKNESS', what: 'Leather thickness', before: '1.2–1.4 mm', after: '1–1.2 mm', bomLineId: uid('6262', 1) },
          ],
          reviews: [{ id: uid('6363', 1), status: 'NOTIFIED', holdsLabel: true, answeredOn: null, answerReference: null, notifiedAt: at(14, 10) }],
          labelHeld: true,
        },
      ],
    }
  return {
    styleId: STYLE_ID,
    revision: r(REV.r3, 3, 'DRAFT'),
    certificates: [
      {
        certificate,
        comparedRevision: r(REV.r2, 2, 'RELEASED'),
        changes: [
          { kind: 'PROTECTOR', what: 'Protector model', before: 'DEMO-PROT-GOM-1 Gomitiera livello 1', after: 'DEMO-PROT-GOM-2 Gomitiera livello 2', bomLineId: uid('6262', 2) },
          { kind: 'LINING', what: 'Lining', before: 'DEMO-FOD-200 Fodera rete', after: 'DEMO-FOD-210 Fodera rete leggera', bomLineId: uid('6262', 3) },
        ],
        reviews: [],
        labelHeld: false,
      },
    ],
  }
}

export function demoCompliance(options: { revision?: Revision; docs?: 'current' | 'missing' | 'older'; notPpe?: boolean; label?: boolean } = {}): StyleComplianceView {
  const rev = options.revision ?? REVISIONS[1]!
  const notPpe = !!options.notPpe
  const cells: StyleComplianceView['coverage']['cells'] = notPpe
    ? []
    : (['BLK', 'ANT', 'RED'] as const).flatMap((key) =>
        SIZES.map((size) => {
          const covered = size !== '58'
          return {
            colourwayId: CW[key],
            size,
            label: size,
            offered: !(key === 'ANT' && size === '58'),
            status: covered ? ('COVERED' as const) : ('NOT_COVERED' as const),
            certificate: covered ? CERT : null,
            coverageId: covered ? uid('1313', 1) : null,
            daysToExpiry: covered ? 47 : null,
            expiringSoon: covered,
            message: 'x',
            reasons: covered ? [] : [{ code: 'size_not_covered' as const, message: 'x', certificateId: CERT.id }],
          }
        }),
      )
  const docs = options.docs ?? 'current'
  const doc = (kind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION', language: string, n: number): StyleComplianceView['documents']['declarations'][number] => {
    const state = docs === 'current' || (docs === 'older' && language === 'it' && kind === 'USER_INFORMATION') ? 'CURRENT' : docs === 'older' ? 'OLDER_REVISION' : 'MISSING'
    return {
      kind,
      language,
      state,
      revision: state === 'CURRENT' ? rev.revision : state === 'OLDER_REVISION' ? rev.revision - 1 : null,
      document:
        state === 'MISSING'
          ? null
          : {
              id: uid('1414', n),
              kind,
              language,
              revision: state === 'CURRENT' ? rev.revision : rev.revision - 1,
              status: 'ISSUED',
              number: kind === 'DECLARATION_OF_CONFORMITY' ? `DOC-DEMO-JKT-01-R${state === 'CURRENT' ? rev.revision : rev.revision - 1}` : null,
              issuedAt: at(13, 10),
              currentFile: { id: uid('1515', n), originalName: `${kind === 'DECLARATION_OF_CONFORMITY' ? 'DoC' : 'Nota-informativa'}-DEMO-JKT-01-${language}.pdf`, sizeBytes: 182_400 + n * 1000, sha256: 'a'.repeat(64), availableAt: at(13, 10) },
              versions: 1,
              pendingUpload: false,
            },
      pendingUpload: false,
      message: 'x',
    }
  }
  const languages = ['it', 'en', 'de']
  const declarations = notPpe ? [] : languages.map((language, index) => doc('DECLARATION_OF_CONFORMITY', language, index + 1))
  const leaflets = notPpe ? [] : languages.map((language, index) => doc('USER_INFORMATION', language, index + 11))
  const checks: StyleComplianceView['checks'] = [
    { code: 'REVISION', state: rev.status === 'RELEASED' ? 'OK' : 'BLOCKED', blocks: ['PRODUCTION'], message: 'x', problems: [] },
    { code: 'LABEL_TEMPLATE', state: options.label === false ? 'BLOCKED' : 'OK', blocks: ['PRODUCTION', 'LABELS'], message: 'x', problems: [] },
    { code: 'CERTIFICATE', state: notPpe ? 'NOT_REQUIRED' : 'BLOCKED', blocks: ['PRODUCTION', 'LABELS', 'SHIPPING'], message: 'x', problems: notPpe ? [] : [{ path: `cells/${CW.BLK}/58/certificate`, message: 'x' }, { path: `cells/${CW.RED}/58/certificate`, message: 'x' }] },
    { code: 'DECLARATION_OF_CONFORMITY', state: notPpe ? 'NOT_REQUIRED' : docs === 'current' ? 'OK' : 'BLOCKED', blocks: ['SHIPPING'], message: 'x', problems: [] },
    { code: 'USER_INFORMATION', state: notPpe ? 'NOT_REQUIRED' : docs === 'current' ? 'OK' : 'BLOCKED', blocks: ['SHIPPING'], message: 'x', problems: [] },
  ]
  const offered = cells.filter((cell) => cell.offered)
  return {
    style: { id: STYLE_ID, code: 'DEMO-JKT-01', name: 'Giacca Touring Demo', status: 'ACTIVE', companyId: COMPANY_ID, productType: 'JACKET', brandPartyId: null, mtmAllowed: false },
    date: '2026-10-29',
    classification: notPpe
      ? { isPpe: false, said: true, category: 'NOT_PPE', standard: null, standardCode: null, part: null, edition: null, ppeClass: null, partClass: null, certificateRequired: false, documentsRequired: false, legalMaker: 'COMPANY', message: 'x' }
      : { isPpe: true, said: true, category: 'CATEGORY_II', standard: 'EN 17092-4:2020', standardCode: 'EN 17092', part: '4', edition: '2020', ppeClass: 'A', partClass: 'A', certificateRequired: true, documentsRequired: true, legalMaker: 'COMPANY', message: 'x' },
    revision: { id: rev.id, revision: rev.revision, status: rev.status, releasedAt: rev.releasedAt, isReleased: rev.status === 'RELEASED', labelTemplate: options.label === false ? null : { id: uid('8888', 1), code: 'ETI-DEMO-JKT', revision: 2, status: 'ACTIVE', languages } },
    releasedRevision: { id: REV.r2, revision: 2 },
    revisions: REVISIONS.map((entry) => ({ id: entry.id, revision: entry.revision, status: entry.status })),
    coverage: {
      required: !notPpe,
      colourways: notPpe ? [] : [{ id: CW.BLK, code: 'NERO', name: 'Nero', status: 'ACTIVE' }, { id: CW.ANT, code: 'ANTR', name: 'Antracite', status: 'ACTIVE' }, { id: CW.RED, code: 'ROSSO', name: 'Rosso corsa', status: 'ACTIVE' }],
      sizes: notPpe ? [] : SIZES,
      cells,
      counts: {
        cells: cells.length,
        offered: offered.length,
        covered: offered.filter((cell) => cell.status === 'COVERED').length,
        expiringSoon: offered.filter((cell) => cell.expiringSoon).length,
        notCovered: offered.filter((cell) => cell.status === 'NOT_COVERED').length,
        expired: 0,
        suspended: 0,
      },
      certificates: notPpe ? [] : [{ coverageId: uid('1313', 1), colourwayIds: [CW.BLK, CW.ANT, CW.RED], sizes: SIZES.slice(0, 6), allowsMadeToMeasure: false, certificate: { ...CERT, notifiedBodyName: 'Organismo Notificato Demo', daysToExpiry: 47 } }],
    },
    documents: {
      required: !notPpe,
      expectedLanguages: notPpe ? [] : languages,
      declarations,
      leaflets,
      takenBack: [],
      maker: notPpe ? null : { makerPartyId: null, makerName: 'Officina Demo S.r.l.', makerAddress: 'Via dell’Esempio 1, 00000 Città Demo (IT)' },
    },
    fibres: null,
    checks,
    blockers: checks.filter((check) => check.state === 'BLOCKED'),
  }
}

// ---- a material picked for a new BOM line ----------------------------------------------------------------------------------

export const MATERIAL: MaterialView = {
  id: uid('4400', 9),
  companyId: null,
  code: 'PEL-CAP-09',
  name: 'Pelle di capra 0,9 mm (demo)',
  nameI18n: null,
  kind: 'LEATHER',
  sourcing: 'BUY',
  tracking: 'LOT',
  baseUom: 'FT2',
  purchaseUom: 'HIDE',
  consumptionUom: 'FT2',
  defaultSupplier: { id: uid('6666', 9), code: 'CONC-DEMO', name: 'Conceria Demo' },
  supplierArticleCode: 'CD-0909',
  isPpeComponent: false,
  requiresCrViTest: true,
  crViLimitMgKg: '3',
  currency: 'EUR',
  colourCount: 2,
  status: 'ACTIVE',
  version: 2,
  updatedAt: at(20, 9),
  units: { base: { uom: 'FT2', factor: '1', fixed: true }, purchase: { uom: 'HIDE', factor: '6.5', fixed: false }, consumption: { uom: 'FT2', factor: '1', fixed: true } },
  animalSpecies: 'Capra',
  tannage: null,
  grade: 'A',
  finish: null,
  thicknessMinMm: '0.8',
  thicknessMaxMm: '1.0',
  composition: null,
  animalOrigin: true,
  attributes: null,
  colours: [
    { id: uid('4499', 1), code: 'NERO', name: 'Nero', supplierColourCode: 'CD-N01', colourId: COLOURS[0]!.id, status: 'ACTIVE', version: 1, createdAt: at(20, 9), updatedAt: at(20, 9) },
    { id: uid('4499', 2), code: 'TESTA', name: 'Testa di moro', supplierColourCode: 'CD-T07', colourId: null, status: 'ACTIVE', version: 1, createdAt: at(20, 9), updatedAt: at(20, 9) },
  ],
  warnings: [],
  createdAt: at(20, 9),
  createdById: uid('3333', 1),
}

// ---- B-TH-261: the style's docked thread (the rule of picture 38; it replaces the record panels' Activity tab) ----------------------

/**
 * The style's made-up docked thread for a design case: a private-label style's thread with its brand only (made-up, "Reply to"
 * that brand), our own collection's notes only (no mail, no party); none before the style is read or without threads.read.
 */
export function styleThread(model: StyleRecordViewModel): ReactElement | null {
  const style = model.style.status === 'ready' ? model.style.value : null
  if (!style || !model.can.thread) return null
  return designDockedThread({ recordType: 'Style', record: style.code, party: style.brand ? { name: style.brand.name, role: 'customer' } : null })
}

/** The design view of every Style studio screen: the studio with its docked thread. */
export function StyleDesign({ model }: { model: StyleRecordViewModel }): ReactElement {
  return createElement(StyleRecordView, { model, thread: styleThread(model) })
}

/** B-TH-261: a private-label style (made for a brand: its thread is that brand's only). */
export const PRIVATE_LABEL_BRAND = { id: BRANDS[0]!.id, code: BRANDS[0]!.code, name: BRANDS[0]!.tradeName ?? BRANDS[0]!.legalName }
// ---- end B-TH-261

// ---- the studio's view model ------------------------------------------------------------------------------------------------

export function recordModel(role: keyof typeof GRAINS, overrides: Partial<StyleRecordViewModel> = {}): StyleRecordViewModel {
  const can = CAN[role]
  return {
    prefix: PREFIX,
    tab: 'overview',
    can,
    grains: GRAINS[role],
    companyId: COMPANY_ID,
    style: { status: 'ready', value: demoStyle() },
    revisionId: REV.r3,
    bom: can.bomView ? { status: 'ready', value: demoBom() } : { status: 'idle' },
    routing: can.routingView ? { status: 'ready', value: demoRouting() } : { status: 'idle' },
    cost: { status: 'idle' },
    costCompare: null,
    compliance: can.complianceTab ? { status: 'ready', value: demoCompliance() } : { status: 'idle' },
    typeChanges: { status: 'idle' },
    taskPeople: null,
    libraries: { scales: SCALES, colours: COLOURS, brands: can.brands ? BRANDS : null, labels: null, workshops: can.workshops ? WORKSHOPS : null },
    materials: {},
    materialSearch: { query: '', results: null, problem: null },
    bomView: 'lines',
    costCell: null,
    save: { state: 'saved', at: at(29, 9, 12) },
    dialog: null,
    busy: false,
    notice: null,
    changed: null,
    // B-TH-261: the person whose thread width the frame remembers; "Start a project" (threads.read reads projects; making one is
    // projects.manage — the product office here).
    personId: uid('3333', 1),
    projects: { view: can.thread, manage: can.manage },
    duplicate: null,
    bomImport: null,
    // owb-pd4 (steps 4.3, 4.4): How it is made, the open orders (no money in them), the agreed price range (the Owner only here).
    routeSummary: DEMO_ROUTE,
    ...(role === 'designer' ? {} : { orders: { status: 'ready' as const, value: DEMO_STYLE_ORDERS }, ordersOpen: true }),
    ...(role === 'owner' ? { agreed: { status: 'ready' as const, value: ROWS[0]! } } : {}),
    ...overrides,
  }
}

// ---- owb-pd4: How it is made and the open orders of DEMO-JKT-01 (made up) --------------------------------------------------

/** The route summary of revision 3 (pd1 shape: department, number, short name, tone, icon — never a minute). */
export const DEMO_ROUTE: RouteSummaryStep[] = [
  { departmentId: uid('6666', 1), number: 1, shortName: 'Pattern', tone: 'blue', icon: 'ruler' },
  { departmentId: uid('6666', 2), number: 2, shortName: 'Cutting', tone: 'orange', icon: 'scissors' },
  { departmentId: uid('6666', 4), number: 4, shortName: 'Stitching', tone: 'cyan', icon: 'shirt' },
  { departmentId: uid('6666', 5), number: 5, shortName: 'Quality', tone: 'purple', icon: 'shield-check' },
  { departmentId: uid('6666', 6), number: 6, shortName: 'Packing', tone: 'yellow', icon: 'package' },
]

/** The open order lines of DEMO-JKT-01 (pd1 shape): two orders in sizes, one made to measure per rider. */
export const DEMO_STYLE_ORDERS: StyleOrders = {
  lines: [
    { orderId: uid('5555', 1), orderNumber: 'SO-2026-0141', customer: { id: BRANDS[0]!.id, code: 'BR-DEMO', name: 'Brand Alpha' }, lineId: uid('5556', 1), quantity: 24, sizes: '48–56', revision: 2, measurement: null, life: 'IN_PRODUCTION' },
    { orderId: uid('5555', 1), orderNumber: 'SO-2026-0141', customer: { id: BRANDS[0]!.id, code: 'BR-DEMO', name: 'Brand Alpha' }, lineId: uid('5556', 2), quantity: 6, sizes: '58', revision: 2, measurement: null, life: 'IN_PRODUCTION' },
    { orderId: uid('5555', 2), orderNumber: 'SO-2026-0152', customer: { id: uid('4444', 9), code: 'BR-BETA', name: 'Brand Beta' }, lineId: uid('5556', 3), quantity: 1, sizes: null, revision: 3, measurement: 'FILE', life: 'CONFIRMED' },
    { orderId: uid('5555', 3), orderNumber: 'SO-2026-0158', customer: { id: uid('4444', 9), code: 'BR-BETA', name: 'Brand Beta' }, lineId: uid('5556', 4), quantity: 1, sizes: null, revision: 3, measurement: 'MISSING', life: 'SENT' },
  ],
  totals: { openOrders: 3, openPieces: 32 },
  // owr-s5-f5a (PRODUCTS row 7; prod.js:34 `prodOrders`): Where it is used — every order but a cancelled or withdrawn one, newest first:
  // a customer's Draft order (no number yet), the three open ones, a delivered one; seven in all (one more than the six shown).
  used: {
    count: 7,
    orders: [
      { kind: 'REQUEST', id: uid('5557', 1), number: null, subject: 'Race suits 2027', customer: 'Brand Beta', pieces: 4, life: 'DRAFT' },
      { kind: 'ORDER', id: uid('5555', 3), number: 'SO-2026-0158', subject: null, customer: 'Brand Beta', pieces: 1, life: 'SENT' },
      { kind: 'ORDER', id: uid('5555', 2), number: 'SO-2026-0152', subject: 'Rider measurements', customer: 'Brand Beta', pieces: 1, life: 'CONFIRMED' },
      { kind: 'ORDER', id: uid('5555', 1), number: 'SO-2026-0141', subject: 'Team jackets', customer: 'Brand Alpha', pieces: 30, life: 'IN_PRODUCTION' },
      { kind: 'ORDER', id: uid('5555', 4), number: 'SO-2026-0127', subject: null, customer: 'Brand Alpha', pieces: 12, life: 'DELIVERED' },
      { kind: 'ORDER', id: uid('5555', 5), number: 'SO-2026-0119', subject: 'Spring range', customer: 'Brand Alpha', pieces: 8, life: 'DELIVERED' },
    ],
  },
}

// ---- materials of the BOM (their colours fill the colour grid) ---------------------------------------------------------

/** The material of BOM line n, with the colours its lines name (ids as `line()` makes them). */
export function lineMaterial(n: number): MaterialView {
  const line = demoLines(true).find((entry) => entry.seq === n * 10)!
  const codes = ['NERO', 'ANTR', 'ROSSO']
  return {
    ...MATERIAL,
    id: line.item.id,
    code: line.item.code,
    name: line.item.name,
    kind: line.item.kind,
    baseUom: line.item.baseUom,
    consumptionUom: line.item.baseUom,
    purchaseUom: line.item.kind === 'LEATHER' ? 'HIDE' : line.item.baseUom,
    units: {
      base: { uom: line.item.baseUom, factor: '1', fixed: true },
      purchase: line.item.kind === 'LEATHER' ? { uom: 'HIDE', factor: '52.5', fixed: false } : { uom: line.item.baseUom, factor: '1', fixed: true },
      consumption: { uom: line.item.baseUom, factor: '1', fixed: true },
    },
    colours: codes.map((code) => ({ ...itemColour(n, code), supplierColourCode: `S-${code}`, colourId: null, version: 1, createdAt: at(15, 9), updatedAt: at(15, 9) })),
    colourCount: 3,
  }
}

export const LINE_MATERIALS: Record<string, MaterialView> = Object.fromEntries([1, 6, 7].map((n) => [uid('4400', n), lineMaterial(n)]))

export const MATERIAL_RESULTS = [MATERIAL, lineMaterial(2), lineMaterial(3)].map(({ units: _units, standardCostPerPurchaseUnit: _a, standardCostPerConsumptionUnit: _b, animalSpecies: _c, tannage: _d, grade: _e, finish: _f, thicknessMinMm: _g, thicknessMaxMm: _h, composition: _i, animalOrigin: _j, attributes: _k, colours: _l, warnings: _m, createdAt: _n, createdById: _o, ...row }) => row)

// ---- the cost sheet (made-up prices and rates; every figure worked out below from the BOM and the routing) ----------------------

/** € per base unit. */
const PRICE: Record<string, string | null> = { 'PEL-BOV-12': '3.2', 'FOD-MESH': '4.5', 'MEM-WP-3L': '9.8', 'PROT-SPAL-L2': '6.4', 'PROT-GOM-L2': '5.9', 'ZIP-DIV-8': '2.75', 'FILO-40': '0.012', 'ETI-CURA': '0.18' }
/** € per standard minute and planned efficiency %. */
const RATE: Record<string, [string, string]> = { CUTTING: ['0.62', '100'], SEWING: ['0.55', '80'], ASSEMBLY: ['0.5', '100'], FINISHING: ['0.48', '100'], INSPECTION: ['0.6', '100'] }
const CATEGORY: Record<string, CostSheetView['cells'][number]['material']['lines'][number]['category']> = { LEATHER: 'LEATHER', LINING: 'MATERIALS', MEMBRANE: 'MATERIALS', PROTECTOR: 'MATERIALS', TRIM: 'TRIMS', THREAD: 'TRIMS', LABEL: 'TRIMS' }
const fix = (value: number) => value.toFixed(6)

export function demoCost(options: { revision?: Revision; noPrice?: boolean } = {}): CostSheetView {
  const rev = options.revision ?? REVISIONS[0]!
  const lines = demoLines(rev.status !== 'DRAFT')
  const routing = demoRouting({ revision: rev })
  const prices = options.noPrice ? { ...PRICE, 'MEM-WP-3L': null } : PRICE
  const missing: CostSheetView['missing'] = []
  if (lines.some((line) => line.bySize.some((entry) => entry.qty === null))) missing.push({ key: 'BOM_QUANTITY:58', code: 'BOM_QUANTITY', itemId: null, lineId: lines[0]!.id, size: '58', workCentreKind: null, message: 'x' })
  if (options.noPrice) missing.push({ key: 'MATERIAL_PRICE:MEM', code: 'MATERIAL_PRICE', itemId: lines[2]!.item.id, lineId: null, size: null, workCentreKind: null, message: 'x' })
  const cells = (['BLK', 'ANT', 'RED'] as const).flatMap((key) =>
    SIZES.map((size) => {
      const keys: string[] = []
      const materialLines = lines.map((line) => {
        const bySize = line.bySize.find((entry) => entry.size === size)!
        const price = prices[line.item.code] ?? null
        const amount = bySize.base !== null && price !== null ? Number(bySize.base) * Number(price) : null
        if (bySize.base === null) keys.push('BOM_QUANTITY:58')
        if (price === null) keys.push('MATERIAL_PRICE:MEM')
        return { lineId: line.id, seq: line.seq, itemId: line.item.id, code: line.item.code, category: CATEGORY[line.item.kind]!, placement: line.placement, qty: bySize.qty, uom: line.uom, wastagePct: line.wastagePct, baseQuantity: bySize.base, baseUom: line.item.baseUom, unitCost: price, amount: amount === null ? null : fix(amount) }
      })
      const known = (category?: string) => materialLines.filter((line) => !category || line.category === category).reduce((sum, line) => sum + Number(line.amount ?? 0), 0)
      const materialComplete = materialLines.every((line) => line.amount !== null)
      const labourLines = routing.minutes.byKind.map((entry) => {
        const [rate, efficiency] = RATE[entry.workCentreKind] ?? ['0.5', '100']
        return { workCentreKind: entry.workCentreKind, steps: entry.steps, minutes: entry.minutes, costPerMinute: rate, plannedEfficiencyPct: efficiency, amount: fix((Number(entry.minutes) * Number(rate)) / (Number(efficiency) / 100)) }
      })
      const material = known()
      const labour = labourLines.reduce((sum, line) => sum + Number(line.amount), 0)
      const base = material + labour
      const overhead = base * 0.12
      const complete = materialComplete
      const categories = (['LEATHER', 'MATERIALS', 'TRIMS'] as const).map((category) => ({ category, complete: materialLines.filter((line) => line.category === category).every((line) => line.amount !== null), amount: fix(known(category)) }))
      let running = 0
      const waterfall = [
        ...categories.map((category) => {
          running += Number(category.amount)
          return { step: 'MATERIAL' as const, category: category.category, workCentreKind: null, complete: category.complete, amount: category.amount, runningTotal: fix(running) }
        }),
        ...labourLines.map((line) => {
          running += Number(line.amount)
          return { step: 'LABOUR' as const, category: null, workCentreKind: line.workCentreKind, complete: true, amount: line.amount, runningTotal: fix(running) }
        }),
        { step: 'OVERHEAD' as const, category: null, workCentreKind: null, complete, amount: fix(overhead), runningTotal: fix(running + overhead) },
      ]
      return {
        colourwayId: CW[key],
        size,
        complete,
        missing: [...new Set(keys)],
        minutes: routing.minutes.perGarment,
        material: { complete: materialComplete, amount: fix(material), byCategory: categories, lines: materialLines },
        labour: { complete: true, amount: fix(labour), lines: labourLines },
        overhead: { overheadPct: '12', base: fix(base), amount: fix(overhead) },
        knownTotal: fix(base + overhead),
        total: complete ? fix(base + overhead) : null,
        waterfall,
      }
    }),
  )
  const sheet = {
    style: { ...STYLE_REF, status: 'ACTIVE', baseSize: '52' },
    revision: { id: rev.id, revision: rev.revision, status: rev.status, version: rev.version },
    estimate: rev.status === 'DRAFT',
    sizes: SIZES,
    colourways: [
      { id: CW.BLK, code: 'NERO', name: 'Nero' },
      { id: CW.ANT, code: 'ANTR', name: 'Antracite' },
      { id: CW.RED, code: 'ROSSO', name: 'Rosso corsa' },
    ],
    computedAt: at(29, 9, 30),
    currency: 'EUR',
    companyId: COMPANY_ID,
    on: '2026-10-29',
    complete: missing.length === 0,
    missing,
    inputs: {
      materials: lines.map((line) => ({
        itemId: line.item.id,
        code: line.item.code,
        name: line.item.name,
        kind: line.item.kind,
        category: CATEGORY[line.item.kind]!,
        source: 'STANDARD' as const,
        baseUom: line.item.baseUom,
        standardCost: prices[line.item.code] ?? null,
        currency: 'EUR',
        asOf: prices[line.item.code] ? at(18, 9) : null,
        purchaseUom: line.item.kind === 'LEATHER' ? ('HIDE' as const) : line.item.baseUom,
        standardCostPerPurchaseUnit: prices[line.item.code] ? fix(Number(prices[line.item.code]) * (line.item.kind === 'LEATHER' ? 52.5 : 1)) : null,
      })),
      labour: routing.minutes.byKind.map((entry) => ({ workCentreKind: entry.workCentreKind, steps: entry.steps, minutes: entry.minutes, source: 'LABOUR_RATE' as const, rateId: uid('3131', 1), companyId: null, costPerMinute: RATE[entry.workCentreKind]![0], currency: 'EUR', plannedEfficiencyPct: RATE[entry.workCentreKind]![1], validFrom: '2026-01-01' })),
      overhead: { source: 'OVERHEAD_RULE', ruleId: uid('3132', 1), companyId: null, overheadPct: '12', updatedAt: at(2, 9) },
    },
    cells,
  }
  // The money fields are branded by grain in the contract; made-up figures are plain strings.
  return sheet as unknown as CostSheetView
}

/** The sheet as a person without the cost grain receives it: every money field left out by the API (the overhead percent, owr-b-81, and the planned efficiency, owr-b-82, too). */
export function withoutCost(sheet: CostSheetView): CostSheetView {
  const strip = <T extends object>(value: T, fields: readonly string[]): T => Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key))) as T
  return {
    ...sheet,
    inputs: {
      materials: sheet.inputs.materials.map((material) => strip(material, ['standardCost', 'standardCostPerPurchaseUnit'])),
      labour: sheet.inputs.labour.map((rate) => strip(rate, ['costPerMinute', 'plannedEfficiencyPct'])),
      overhead: strip(sheet.inputs.overhead, ['overheadPct']),
    },
    cells: sheet.cells.map((cell) => ({
      ...strip(cell, ['knownTotal', 'total']),
      material: { ...strip(cell.material, ['amount']), byCategory: cell.material.byCategory.map((category) => strip(category, ['amount'])), lines: cell.material.lines.map((line) => strip(line, ['unitCost', 'amount'])) },
      labour: { ...strip(cell.labour, ['amount']), lines: cell.labour.lines.map((line) => strip(line, ['costPerMinute', 'plannedEfficiencyPct', 'amount'])) },
      overhead: cell.overhead ? strip(cell.overhead, ['overheadPct', 'base', 'amount']) : null,
      waterfall: cell.waterfall.map((step) => strip(step, ['amount', 'runningTotal'])),
    })) as CostSheetView['cells'],
  }
}

/** The draft's change against revision 2: the cells it touches (made up: the level 2 protectors add €3.10 a garment). */
export function demoCompare(): CostDiffView {
  const diff = {
    style: { ...STYLE_REF, status: 'ACTIVE', baseSize: '52' },
    from: { id: REV.r2, revision: 2, status: 'RELEASED', version: 3, complete: true, missing: [] },
    to: { id: REV.r3, revision: 3, status: 'DRAFT', version: 7, complete: false, missing: [] },
    currency: 'EUR',
    companyId: COMPANY_ID,
    on: '2026-10-29',
    computedAt: at(29, 9, 30),
    cells: (['BLK', 'ANT', 'RED'] as const).flatMap((key) => SIZES.filter((size) => size !== '58').map((size) => ({ colourwayId: CW[key], size, from: null, to: null, materialCostChange: '3.1', labourCostChange: '0', overheadCostChange: '0.372', totalChange: '3.472', materials: [], labour: [] }))),
    unchanged: 0,
  }
  return diff as unknown as CostDiffView
}

// ---- W2a: copy a style, list prices, subcontracted steps, sheet imports (made-up) ------------------------------------------

/** The Duplicate offer of DEMO-JKT-01 (parts from its released revision 2), as `GET …/duplicate` answers it. */
export function demoOffer(options: { held?: boolean; noRevision?: boolean; dropped?: string[]; ofCustomers?: number } = {}): DuplicateOfferView {
  const revision = options.noRevision ? null : { id: REV.r2, revision: 2, status: 'RELEASED' as const }
  const no = (reason: string, reasonCode: DuplicateOfferView['parts'][number]['reasonCode'], facts: { revision?: number; label?: string; labelRevision?: number } = {}) => ({
    available: false,
    count: null,
    reason,
    reasonCode,
    reasonFacts: { style: 'DEMO-JKT-01', revision: facts.revision ?? null, label: facts.label ?? null, labelRevision: facts.labelRevision ?? null, permission: null, everyCompany: false },
  })
  const yes = { reasonCode: null, reasonFacts: null }
  return {
    source: { id: STYLE_ID, code: 'DEMO-JKT-01', name: 'Giacca Touring Demo', status: 'ACTIVE' },
    revision,
    parts: [
      revision ? { part: 'BOM', available: true, count: 8, reason: null, ...yes } : { part: 'BOM', ...no('DEMO-JKT-01 has no version yet.', 'NO_REVISION') },
      revision ? { part: 'ROUTING', available: true, count: 9, reason: null, ...yes } : { part: 'ROUTING', ...no('DEMO-JKT-01 has no version yet.', 'NO_REVISION') },
      options.held ? { part: 'MEASUREMENTS', ...no('DEMO-JKT-01 is not made to measure.', 'NOT_MADE_TO_MEASURE') } : { part: 'MEASUREMENTS', available: true, count: null, reason: null, ...yes },
      options.held || !revision
        ? { part: 'LABELS', ...(revision ? no("Label LBL-DEMO-01 r2 is DEMO-JKT-01's own label: make one for the copy in Compliance.", 'OWN_LABEL', { revision: 2, label: 'LBL-DEMO-01', labelRevision: 2 }) : no('DEMO-JKT-01 has no version yet.', 'NO_REVISION')) }
        : { part: 'LABELS', available: true, count: null, reason: null, ...yes },
      // B-W2b-236: the pictures are copied now (held: the style has none).
      options.held ? { part: 'PICTURES', ...no('DEMO-JKT-01 has no pictures.', 'NO_PICTURES') } : { part: 'PICTURES', available: true, count: 6, reason: null, ...yes },
      { part: 'OPTIONS', ...no('Style options are copied once option groups arrive (W2b).', 'NOT_YET') },
    ],
    colourways: 3,
    customerColourways: options.ofCustomers ?? 0,
    droppedSizes: options.dropped ?? [],
  }
}

/** What the copy DEMO-JKT-01-SS made (its revision 1 a draft with the BOM and routing), with two notes. */
export function demoDuplicated(): DuplicatedView {
  const copy = { ...newStyle(), id: uid('7777', 901), code: 'DEMO-JKT-01-SS', name: 'Giacca Touring Demo Estiva', season: 'SS28', copiedFrom: { styleId: STYLE_ID, code: 'DEMO-JKT-01', name: 'Giacca Touring Demo', revisionId: REV.r2, revision: 2 } }
  return {
    style: copy,
    revision: { ...REVISIONS[2]!, id: uid('7777', 902), revision: 1, status: 'DRAFT', changeNote: 'Copied from DEMO-JKT-01 version 2.' },
    copied: { from: { styleId: STYLE_ID, code: 'DEMO-JKT-01', revisionId: REV.r2, revision: 2 }, parts: ['BOM', 'ROUTING'], colourways: 3, bomLines: 7, routingSteps: 9, label: false, skus: 0 },
    notes: ['Size(s) 58 are archived in the scale: the copy\'s range leaves them out.', '1 BOM line(s) of colourways left out are not copied.'],
    noteCodes: [
      { code: 'SIZES_ARCHIVED', sizes: ['58'], count: null, colourway: null },
      { code: 'BOM_LINES_LEFT_OUT', sizes: [], count: 1, colourway: null },
    ],
  }
}

/** The routing with two steps done by workshops (sewing the sleeves, the finishing), as the API answers it. */
export function demoSubcontractedRouting(options: { cost?: boolean; revision?: Revision } = {}): RoutingView {
  const routing = demoRouting(options.revision ? { revision: options.revision } : {})
  const fee = (value: string | null) => (options.cost === false ? {} : { pricePerPiece: value })
  const steps = routing.steps.map((step) =>
    step.code === 'CUC-MAN'
      ? { ...step, subcontract: { supplier: { id: WORKSHOPS[0]!.id, code: WORKSHOPS[0]!.code, name: WORKSHOPS[0]!.tradeName! }, ...fee('4.5'), transitDays: 6 } }
      : step.code === 'FIN-STI'
        ? { ...step, subcontract: { supplier: { id: WORKSHOPS[1]!.id, code: WORKSHOPS[1]!.code, name: WORKSHOPS[1]!.legalName }, ...fee(null), transitDays: null } }
        : step,
  )
  // The fee is a money field (the cost grain): made-up values typed as the API's answer is (as demoCost does).
  return { ...routing, steps: steps as unknown as RoutingView['steps'], minutes: { ...routing.minutes, subcontracted: 2 } }
}

const importer = (key: 'product.bom' | 'product.operations'): Importer => ({ key, label: key === 'product.bom' ? 'BOM lines' : 'Operations', description: null, columns: [], keyColumns: key === 'product.bom' ? ['style', 'seq'] : ['code'], maxRows: 10000 })

/** A sheet import of a product screen at one step: the upload, the dry run (changes and refused rows) or the result. */
export function demoSheetImport(key: 'product.bom' | 'product.operations', step: 'upload' | 'planned' | 'applied', rights: { run: boolean; apply: boolean } = { run: true, apply: true }): SheetImport {
  const draft = blankDraft(key, COMPANY_ID, 'it')
  const bom = key === 'product.bom'
  const layout = {
    format: 'csv' as const,
    sheet: null,
    sheets: [],
    encoding: 'utf-8',
    delimiter: ';',
    headers: bom ? ['Modello', 'Posizione', 'Materiale', 'Qta', 'Sfrido %', 'Qta per taglia', 'Nota'] : ['Codice', 'Nome', 'Reparto', 'Minuti', 'Macchina'],
    columns: bom
      ? [
          { index: 0, header: 'Modello', column: 'style' },
          { index: 1, header: 'Posizione', column: 'seq' },
          { index: 2, header: 'Materiale', column: 'material' },
          { index: 3, header: 'Qta', column: 'qty' },
          { index: 4, header: 'Sfrido %', column: 'wastagePct' },
          { index: 5, header: 'Qta per taglia', column: 'sizes' },
        ]
      : [
          { index: 0, header: 'Codice', column: 'code' },
          { index: 1, header: 'Nome', column: 'name' },
          { index: 2, header: 'Reparto', column: 'workCentreKind' },
          { index: 3, header: 'Minuti', column: 'standardMinutes' },
          { index: 4, header: 'Macchina', column: 'machineType' },
        ],
    ignored: bom ? [{ index: 6, header: 'Nota', reason: 'Not a column of this import (ignored).' }] : [],
  }
  const base: ImportJob = {
    id: uid('4141', bom ? 1 : 2),
    companyId: COMPANY_ID,
    importerKey: key,
    importerLabel: bom ? 'BOM lines' : 'Operations',
    fileId: uid('4141', bom ? 11 : 12),
    fileName: bom ? 'DEMO-JKT-01-r3-bom.csv' : 'operazioni-demo.csv',
    fileStatus: 'AVAILABLE',
    sheetName: null,
    encoding: 'utf-8',
    numberFormat: 'it',
    mapping: null,
    layout,
    status: step === 'applied' ? 'APPLIED' : 'PLANNED',
    mode: step === 'applied' ? 'APPLY' : 'DRY_RUN',
    rowCount: bom ? 9 : 7,
    createCount: 1,
    updateCount: bom ? 2 : 3,
    unchangedCount: bom ? 5 : 3,
    errorCount: 1,
    appliedCount: step === 'applied' ? (bom ? 3 : 4) : 0,
    skippedCount: 0,
    issues: null,
    error: null,
    plannedAt: at(30, 9, 2),
    applyRequestedAt: step === 'applied' ? at(30, 9, 4) : null,
    appliedAt: step === 'applied' ? at(30, 9, 5) : null,
    cancelledAt: null,
    version: step === 'applied' ? 5 : 3,
    createdAt: at(30, 9, 1),
    updatedAt: at(30, 9, 5),
    createdById: null,
  }
  const rows: ImportRow[] = bom
    ? [
        { rowNumber: 2, action: 'UPDATE', key: '["DEMO-JKT-01",10]', recordId: uid('4400', 1), errors: null, before: { wastagePct: '12' }, after: { wastagePct: '15' }, outcome: null, note: null, appliedAt: null },
        { rowNumber: 5, action: 'UPDATE', key: '["DEMO-JKT-01",40]', recordId: uid('4400', 4), errors: null, before: { sizes: '50=0,8;52=0,8' }, after: { sizes: '50=0,8;52=0,85' }, outcome: null, note: null, appliedAt: null },
        { rowNumber: 9, action: 'CREATE', key: '["DEMO-JKT-01",95]', recordId: null, errors: null, after: { material: 'ETI-TAGLIA', qty: '1' }, outcome: null, note: null, appliedAt: null },
      ]
    : [
        { rowNumber: 2, action: 'UPDATE', key: '["DEMO-CUC-SPALLA"]', recordId: uid('4901', 2), errors: null, before: { standardMinutes: '6.2' }, after: { standardMinutes: '6.5' }, outcome: null, note: null, appliedAt: null },
        { rowNumber: 7, action: 'CREATE', key: '["DEMO-CUC-TASCA"]', recordId: null, errors: null, after: { name: 'Cucitura tasca', workCentreKind: 'SEWING', standardMinutes: '3.4' }, outcome: null, note: null, appliedAt: null },
      ]
  const refused: ImportRow[] = [
    bom
      ? { rowNumber: 7, action: 'ERROR', key: '["DEMO-JKT-02",20]', recordId: null, errors: [{ column: 'style', message: 'DEMO-JKT-02 has no draft version: start one first.' }], outcome: null, note: null, appliedAt: null }
      : { rowNumber: 5, action: 'ERROR', key: '["DEMO-XX"]', recordId: null, errors: [{ column: 'workCentreKind', message: 'Expected one of the departments.' }], outcome: null, note: null, appliedAt: null },
  ]
  const wizard = step === 'upload' ? emptyWizard({ ...draft, file: { name: base.fileName, size: 2048 } }) : { ...emptyWizard(draft, base), refused: { items: refused, problem: null }, changes: { items: step === 'planned' ? rows : [], problem: null } }
  return { wizard, importers: [importer(key)], rights: { view: true, run: rights.run, apply: rights.apply, people: false }, companies: [{ id: 'every-company', name: 'Every company' }, { id: COMPANY_ID, name: 'Officina Demo S.r.l.' }] }
}
