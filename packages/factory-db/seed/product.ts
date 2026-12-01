import type { Prisma } from '../src/generated/prisma/client'
import {
  ItemKind,
  ItemSourcing,
  ItemTracking,
  PpeCategory,
  ProductType,
  StyleRevisionStatus,
  StyleStatus,
  Tannage,
  Uom,
  WorkCentreKind,
} from '../src/generated/prisma/enums'
import { seedUuid, type SeedContext } from '../src/seeding'
import { seed as seedParties } from './parties'

/**
 * The product seed, per tenant of seed/_core.ts: one made-up leather jacket style with everything the golden flow's
 * stage 02-style needs, written in the tenant's office scope, as the app does.
 *
 *   materials   leather (bought by the hide, counted and costed in ft², Cr VI tested, black and red), a mesh lining
 *               (rolls of metres, grey) and a shoulder protector, each with a made-up standard cost; the leather and
 *               protector come from the parties seed's supplier P2 (leather: 14 days, at least 5 hides; protectors in
 *               steps of 12, the supplier's own lead time)
 *   sizes       an EU jacket scale 48-56 with body measures; the style uses 50, 52, 54 (base 52)
 *   style       SEED-JKT-01, Category II PPE to EN 17092-3 class AA, for the brand P1, made-to-measure allowed (the
 *               JACKET measurement template, whose points match the parties seed's rider profiles)
 *   colourways  BLK and RED, so 2 x 3 = 6 SKUs
 *   revision 1  DRAFT: the leather in ft² per size with hide wastage and a colour per colourway, the lining in one
 *               colour, two protectors; a routing of cutting, sewing, final inspection and packing with standard minutes
 *   departments owb-b1 (order workflow build): the factory's nine departments, tenant-wide (1 Pattern … 6 Packing on the
 *               floor today; 7 Design, 8 Molding, 9 Assembly for the molded parts), written BEFORE the operations, each
 *               with its ONE default library operation (DEPT-<n>, ids of eight f's: the generated isolation tests copy the
 *               FIRST operation by id, and a copy of a default would break "one default per department"); every seeded
 *               operation and route step names its department (seedDepartmentOfKind, the domain's departmentOfKind table)
 *   routes      owb-pd2w (order workflow build, S4 schema wave "routes"; lead 88's yes in LF shared-asks 07:41; S4 settle 1):
 *               three product types of the whole factory, kind OTHER (Hoodie, T-shirt, Molded part: product types are data,
 *               no ProductType value); the four ready-made routes of design § 5u (Leather garment 1-2-3-4-5-6, Textile on a
 *               line 2-3-4-5-6, Molded part 7-8-5-6, Molded and assembled 7-8-9-5-6; no minutes typed); and the demo
 *               product SEED-KS-01 "Knee slider, molded" of our range (no brand), one size (its own scale SEED-ONE), a
 *               Molded part, revision 1 DRAFT with the molded route as its own (Design → Molding → Quality → Packing: each
 *               department's default operation, no Pattern). Ids of eight f's (never the first row the isolation tests
 *               copy); written after the block above in a transaction of their own, each row once (skipped when it
 *               exists), so a later change by the office is never undone.
 *
 * Every name and code is invented. Idempotent: rows are upserted with fixed times. The revision is left DRAFT (a
 * released revision's parts can never be written again, and the generated isolation tests copy a seeded part); when
 * another step has released it, its parts are left as they are.
 */

/** Fixed instants, so the seed never depends on the clock. */
const AT = new Date('2026-10-28T08:00:00.000Z')

export interface ProductSeed {
  readonly styleId: string
  readonly revisionId: string
  readonly colourwayIds: readonly string[]
  readonly leatherId: string
  readonly protectorId: string
}

/**
 * owb-b1 (order workflow build, schema wave "order workflow 1/1"; LF PL-schema § 2; design order-workflow-2026-11-25
 * prototype core.js and § 5zl): the factory's departments. A number is kept for ever; the short name is the ONE name on
 * every chip, the long name its hint; the tone is one of the 10 grid tones, the icon a lucide id in kebab case (the web chip
 * maps it). The Urdu names are the prototype's DRAFT words: a native reader checks them before a site switches Urdu on.
 */
// owr-b-32 (32.6, look S5 W-4 (3); prototype js/prod.js:240 DEPTS): 7 Design `pencil`, 8 Molding `droplet` (the design's 'drop'), 9 Assembly
// `boxes` — the design's icons (they were pen-tool, cylinder, puzzle). Stitching keeps `shirt`: the design's 'needle' has no lucide icon.
// A database seeded before keeps its icons until it is seeded again or the office changes them in Manage departments.
export const SEED_DEPARTMENTS = [
  { number: 1, name: 'Pattern', shortName: 'Pattern', it: 'Cartamodello', ur: 'پیٹرن', kind: WorkCentreKind.CUTTING, tone: 'blue', icon: 'ruler', floorReady: true },
  { number: 2, name: 'Cutting', shortName: 'Cutting', it: 'Taglio', ur: 'کٹنگ', kind: WorkCentreKind.CUTTING, tone: 'orange', icon: 'scissors', floorReady: true },
  { number: 3, name: 'Patchwork & printing', shortName: 'Patch & print', it: 'Patchwork e stampa', ur: 'پیچ ورک اور پرنٹنگ', kind: WorkCentreKind.FINISHING, tone: 'pink', icon: 'layers', floorReady: true },
  { number: 4, name: 'Stitching', shortName: 'Stitching', it: 'Cucitura', ur: 'سلائی', kind: WorkCentreKind.SEWING, tone: 'cyan', icon: 'shirt', floorReady: true },
  { number: 5, name: 'Quality check', shortName: 'Quality', it: 'Controllo qualità', ur: 'کوالٹی چیک', kind: WorkCentreKind.INSPECTION, tone: 'purple', icon: 'shield-check', floorReady: true },
  { number: 6, name: 'Packing', shortName: 'Packing', it: 'Imballaggio', ur: 'پیکنگ', kind: WorkCentreKind.PACKING, tone: 'yellow', icon: 'package', floorReady: true },
  { number: 7, name: 'Product design', shortName: 'Design', it: 'Progettazione prodotto', ur: 'پروڈکٹ ڈیزائن', kind: WorkCentreKind.FINISHING, tone: 'indigo', icon: 'pencil', floorReady: false },
  { number: 8, name: 'Injection molding', shortName: 'Molding', it: 'Stampaggio a iniezione', ur: 'انجیکشن مولڈنگ', kind: WorkCentreKind.ASSEMBLY, tone: 'brown', icon: 'droplet', floorReady: false },
  { number: 9, name: 'Assembly', shortName: 'Assembly', it: 'Assemblaggio', ur: 'اسمبلی', kind: WorkCentreKind.ASSEMBLY, tone: 'lime', icon: 'boxes', floorReady: false },
] as const

/**
 * owr-b-29 (S5's ask 2026-11-30 20:56, the lead's answer 21:5x; prototype js/prod.js:240 `DEPTS` "the factory's ONE order of
 * departments"): the factory's TURN order — Design · Pattern · Cutting · Molding · Patch & print · Stitching · Assembly · Quality ·
 * Packing — by department number. `seq` = place × 10, the factory's own rule (factory-domain production/departments/rules.ts `seqAt`,
 * the order command's). `seq` only orders lists (the departments window, the board's columns, the floor's lists); it never drives a
 * route or a guard (a basket follows its route's steps).
 */
export const SEED_DEPARTMENT_TURN: readonly number[] = [7, 1, 2, 8, 3, 4, 9, 5, 6]
/** The seeded `seq` of a department number: its place in the TURN order × 10. */
export const seedDepartmentSeq = (number: number): number => (SEED_DEPARTMENT_TURN.indexOf(number) + 1) * 10

/** The seeded department number of a work-centre kind (factory-domain departmentOfKind's table); SUBCONTRACT: none. */
const DEPARTMENT_OF_KIND: Readonly<Record<WorkCentreKind, number | null>> = {
  CUTTING: 2,
  SEWING: 4,
  ASSEMBLY: 9,
  FINISHING: 3,
  INSPECTION: 5,
  PACKING: 6,
  SUBCONTRACT: null,
}

/** The id of a seeded department of the tenant (its number). */
export const seedDepartmentId = (namespace: string, number: number): string => seedUuid(namespace, `product:department:${number}`)

/** The seeded department a route step or operation of this kind belongs to (null: SUBCONTRACT, outside). */
export function seedDepartmentOfKind(namespace: string, kind: WorkCentreKind): string | null {
  const number = DEPARTMENT_OF_KIND[kind]
  return number === null ? null : seedDepartmentId(namespace, number)
}

/**
 * owb-pd2w (S4 schema wave "routes"; design order-workflow-2026-11-25 § 5u, prototype prod.js ROUTE_TPL): the ready-made routes,
 * each a list of seeded department numbers in route order.
 */
export const SEED_ROUTE_TEMPLATES = [
  { key: 'leather', name: 'Leather garment', departments: [1, 2, 3, 4, 5, 6] },
  { key: 'textile', name: 'Textile, on a line', departments: [2, 3, 4, 5, 6] },
  { key: 'molded', name: 'Molded part', departments: [7, 8, 5, 6] },
  { key: 'built', name: 'Molded and assembled', departments: [7, 8, 9, 5, 6] },
] as const

/** owb-pd2w (S4 settle 1): product types are data — profiles of kind OTHER, of the whole factory. */
export const SEED_PRODUCT_TYPES = [
  { key: 'hoodie', code: 'SEED-PT-HOODIE', name: 'Hoodie', it: 'Felpa con cappuccio' },
  { key: 'tshirt', code: 'SEED-PT-TSHIRT', name: 'T-shirt', it: 'T-shirt' },
  { key: 'molded', code: 'SEED-PT-MOLDED', name: 'Molded part', it: 'Parte stampata' },
] as const

/** owb-pd2w: the knee slider's own route (Molded part), with made-up minutes a piece. */
const KNEE_SLIDER_ROUTE = [
  { department: 7, minutes: '30.000' },
  { department: 8, minutes: '4.000' },
  { department: 5, minutes: '2.000' },
  { department: 6, minutes: '1.000' },
] as const

/** The style's size range and the leather (ft²) one jacket of each size takes, before wastage. */
const SIZES = [
  { code: '48', seq: 1, chest: ['92', '96'], height: ['164', '170'] },
  { code: '50', seq: 2, chest: ['96', '100'], height: ['170', '176'], leatherFt2: '43.0000' },
  { code: '52', seq: 3, chest: ['100', '104'], height: ['176', '182'], leatherFt2: '45.0000' },
  { code: '54', seq: 4, chest: ['104', '108'], height: ['182', '188'], leatherFt2: '47.5000' },
  { code: '56', seq: 5, chest: ['108', '112'], height: ['182', '188'] },
] as const

export async function seed(context: SeedContext): Promise<ProductSeed> {
  const { db, namespace } = context
  // The CLI runs the seeds in name order; the style's brand and the materials' supplier come from the parties seed.
  await seedParties(context)
  const id = (key: string): string => seedUuid(namespace, key)
  const tenantId = id('tenant')
  const actorId = id('actor')
  const brandId = id('party:P1')
  const supplierId = id('party:P2')
  const stamp = { createdAt: AT, updatedAt: AT, createdById: actorId }

  const colour = { BLK: id('product:colour:BLK'), RED: id('product:colour:RED'), GRY: id('product:colour:GRY') }
  const colours: (Prisma.ColourCreateManyInput & { id: string })[] = [
    { id: colour.BLK, code: 'SEED-BLK', name: 'Seed black', nameI18n: { it: 'Nero seed', en: 'Seed black' }, hex: '#1A1A1A', ...stamp },
    { id: colour.RED, code: 'SEED-RED', name: 'Seed red', nameI18n: { it: 'Rosso seed', en: 'Seed red' }, hex: '#B3122E', ...stamp },
    { id: colour.GRY, code: 'SEED-GRY', name: 'Seed grey', nameI18n: { it: 'Grigio seed', en: 'Seed grey' }, hex: '#8C8C8C', ...stamp },
  ]

  const item = { leather: id('product:item:leather'), lining: id('product:item:lining'), protector: id('product:item:protector') }
  const items: (Prisma.ItemCreateManyInput & { id: string })[] = [
    {
      id: item.leather,
      code: 'SEED-LEA-100',
      name: 'Seed cowhide 1.2 mm',
      nameI18n: { it: 'Pelle bovina seed 1,2 mm', en: 'Seed cowhide 1.2 mm' },
      kind: ItemKind.LEATHER,
      sourcing: ItemSourcing.BUY,
      tracking: ItemTracking.HIDE,
      baseUom: Uom.FT2,
      // Delivered by the hide: a hide of this made-up article measures 52.5 ft² on average.
      purchaseUom: Uom.HIDE,
      purchaseFactor: '52.50000000',
      consumptionUom: Uom.FT2,
      consumptionFactor: '1',
      defaultSupplierId: supplierId,
      supplierArticleCode: 'SEED-ART-100',
      // The supplier's terms: 14 days, at least 5 hides an order.
      leadTimeDays: 14,
      minOrderQty: '5.0000',
      standardCost: '4.200000',
      animalSpecies: 'bovine',
      tannage: Tannage.CHROME,
      grade: 'A',
      finish: 'full grain',
      thicknessMinMm: '1.10',
      thicknessMaxMm: '1.30',
      animalOrigin: true,
      requiresCrViTest: true,
      crViLimitMgKg: '3.000',
      ...stamp,
    },
    {
      id: item.lining,
      code: 'SEED-LIN-200',
      name: 'Seed mesh lining',
      kind: ItemKind.LINING,
      sourcing: ItemSourcing.BUY,
      tracking: ItemTracking.LOT,
      baseUom: Uom.M,
      purchaseUom: Uom.ROLL,
      purchaseFactor: '50.00000000',
      consumptionUom: Uom.M,
      consumptionFactor: '1',
      standardCost: '3.100000',
      composition: [{ fibre: 'polyester', percent: '100' }],
      ...stamp,
    },
    {
      id: item.protector,
      code: 'SEED-PRO-300',
      name: 'Seed shoulder protector level 2',
      kind: ItemKind.PROTECTOR,
      sourcing: ItemSourcing.BUY,
      tracking: ItemTracking.LOT,
      baseUom: Uom.PCS,
      purchaseUom: Uom.PCS,
      consumptionUom: Uom.PCS,
      defaultSupplierId: supplierId,
      supplierArticleCode: 'SEED-ART-300',
      // No lead time of its own (the supplier's usual one applies); sold in boxes of 12.
      orderMultiple: '12.0000',
      standardCost: '6.500000',
      isPpeComponent: true,
      ...stamp,
    },
  ]

  const itemColour = { leatherBLK: id('product:item-colour:leather:BLK'), leatherRED: id('product:item-colour:leather:RED'), liningGRY: id('product:item-colour:lining:GRY') }
  const itemColours: (Prisma.ItemColourCreateManyInput & { id: string })[] = [
    { id: itemColour.leatherBLK, itemId: item.leather, code: 'BLK', name: 'Black', colourId: colour.BLK, supplierColourCode: 'S-001', ...stamp },
    { id: itemColour.leatherRED, itemId: item.leather, code: 'RED', name: 'Red', colourId: colour.RED, supplierColourCode: 'S-002', ...stamp },
    { id: itemColour.liningGRY, itemId: item.lining, code: 'GRY', name: 'Grey', colourId: colour.GRY, supplierColourCode: 'M-07', ...stamp },
  ]

  const scaleId = id('product:size-scale:EU-JKT')
  const scale: Prisma.SizeScaleCreateManyInput & { id: string } = { id: scaleId, code: 'SEED-EU-JKT', name: 'Seed EU jacket 48-56', ...stamp }
  const sizes: (Prisma.SizeCreateManyInput & { id: string })[] = SIZES.map((size) => ({
    id: id(`product:size:EU-JKT:${size.code}`),
    scaleId,
    code: size.code,
    seq: size.seq,
    bodyMeasures: {
      chest: { min: size.chest[0], max: size.chest[1], unit: 'cm' },
      height: { min: size.height[0], max: size.height[1], unit: 'cm' },
    },
    ...stamp,
  }))

  const templateId = id('product:measurement-template:JACKET')
  const template: Prisma.MeasurementTemplateCreateManyInput & { id: string } = {
    id: templateId,
    code: 'JACKET',
    name: 'Seed jacket measures',
    productType: ProductType.JACKET,
    instructions: 'Measure over a thin base layer, arms relaxed.',
    ...stamp,
  }
  const points: (Prisma.MeasurementPointCreateManyInput & { id: string })[] = [
    { id: id('product:measurement-point:JACKET:chest'), templateId, code: 'chest', name: 'Chest', seq: 1, minValue: '70.00', maxValue: '150.00', howTo: 'Around the fullest part of the chest.', ...stamp },
    { id: id('product:measurement-point:JACKET:waist'), templateId, code: 'waist', name: 'Waist', seq: 2, minValue: '60.00', maxValue: '140.00', howTo: 'Around the natural waist.', ...stamp },
    { id: id('product:measurement-point:JACKET:sleeve'), templateId, code: 'sleeve', name: 'Sleeve', seq: 3, minValue: '50.00', maxValue: '80.00', howTo: 'Shoulder point to wrist, arm bent forward.', ...stamp },
  ]

  // owb-b1: the departments (tenant-wide), then each one's default library operation (ids of eight f's, never the first
  // row the isolation tests copy), then the style's operations, each in the department of its kind.
  const departments: (Prisma.DepartmentCreateManyInput & { id: string })[] = SEED_DEPARTMENTS.map((department) => ({
    id: seedDepartmentId(namespace, department.number),
    number: department.number,
    name: department.name,
    shortName: department.shortName,
    // `ur`: the prototype's draft words, not yet checked by a native reader (Urdu stays off per site until then).
    nameI18n: { en: department.name, it: department.it, ur: department.ur },
    tone: department.tone,
    icon: department.icon,
    workCentreKind: department.kind,
    seq: seedDepartmentSeq(department.number), // owr-b-29: the TURN order × 10 (was the number)
    floorReady: department.floorReady,
    ...stamp,
  }))
  const lastId = (key: string): string => `ffffffff${id(key).slice(8)}`
  const departmentDefaults: (Prisma.OperationCreateManyInput & { id: string })[] = SEED_DEPARTMENTS.map((department) => ({
    id: lastId(`product:operation:DEPT-${department.number}`),
    code: `DEPT-${department.number}`,
    name: department.name,
    // owb-pd-f1b: the library's languages only (it, en: the operation's rules and contracts); the Urdu name is the department's.
    nameI18n: { en: department.name, it: department.it },
    workCentreKind: department.kind,
    standardMinutes: '0.000',
    departmentId: seedDepartmentId(namespace, department.number),
    departmentDefault: true,
    ...stamp,
  }))
  const inDepartment = (kind: WorkCentreKind): string | null => seedDepartmentOfKind(namespace, kind)
  const operation = { cut: id('product:operation:CUT'), sew: id('product:operation:SEW'), qc: id('product:operation:QC'), pack: id('product:operation:PACK') }
  const operations: (Prisma.OperationCreateManyInput & { id: string })[] = [
    { id: operation.cut, code: 'SEED-CUT-LEA', name: 'Cut leather panels', nameI18n: { it: 'Taglio pelle', en: 'Cut leather panels' }, workCentreKind: WorkCentreKind.CUTTING, machineType: 'cutting table', skill: 'cutter', standardMinutes: '14.000', departmentId: inDepartment(WorkCentreKind.CUTTING), ...stamp },
    { id: operation.sew, code: 'SEED-SEW-ASM', name: 'Sew and assemble the body', nameI18n: { it: 'Cucitura e montaggio', en: 'Sew and assemble the body' }, workCentreKind: WorkCentreKind.SEWING, machineType: 'post-bed', skill: 'machinist', standardMinutes: '96.500', departmentId: inDepartment(WorkCentreKind.SEWING), ...stamp },
    { id: operation.qc, code: 'SEED-FIN-QC', name: 'Final inspection', workCentreKind: WorkCentreKind.INSPECTION, standardMinutes: '8.000', departmentId: inDepartment(WorkCentreKind.INSPECTION), ...stamp },
    { id: operation.pack, code: 'SEED-PACK', name: 'Pack', workCentreKind: WorkCentreKind.PACKING, standardMinutes: '3.500', departmentId: inDepartment(WorkCentreKind.PACKING), ...stamp },
  ]

  const styleId = id('product:style:JKT-01')
  const range = ['50', '52', '54']
  const style: Prisma.StyleCreateManyInput & { id: string } = {
    id: styleId,
    code: 'SEED-JKT-01',
    name: 'Seed leather jacket',
    nameI18n: { it: 'Giacca in pelle seed', en: 'Seed leather jacket' },
    description: 'A made-up touring jacket for the seed.',
    productType: ProductType.JACKET,
    season: 'FW27',
    brandPartyId: brandId,
    sizeScaleId: scaleId,
    sizes: range,
    baseSize: '52',
    ppeCategory: PpeCategory.CATEGORY_II,
    ppeStandard: 'EN 17092-3:2020',
    ppeClass: 'AA',
    mtmAllowed: true,
    measurementTemplateId: templateId,
    status: StyleStatus.DRAFT,
    ...stamp,
  }
  const colourway = { BLK: id('product:colourway:JKT-01:BLK'), RED: id('product:colourway:JKT-01:RED') }
  const colourways: (Prisma.ColourwayCreateManyInput & { id: string })[] = [
    { id: colourway.BLK, styleId, code: 'BLK', name: 'Black', colourId: colour.BLK, description: 'Black leather, grey lining.', ...stamp },
    { id: colourway.RED, styleId, code: 'RED', name: 'Red', colourId: colour.RED, description: 'Red leather, grey lining, black stitching.', ...stamp },
  ]
  const variants: (Prisma.VariantCreateManyInput & { id: string })[] = (['BLK', 'RED'] as const).flatMap((code) =>
    range.map((size) => ({ id: id(`product:variant:JKT-01:${code}:${size}`), styleId, colourwayId: colourway[code], size, sku: `SEED-JKT-01-${code}-${size}`, ...stamp })),
  )

  const revisionId = id('product:revision:JKT-01:1')
  // Created DRAFT; its status is never written again here (the product module releases it).
  const revision = { styleId, revision: 1, changeNote: 'First revision.', plannedHideYieldPct: '75.0000', ...stamp }
  const line = { leather: id('product:bom:JKT-01:1:10'), lining: id('product:bom:JKT-01:1:20'), protector: id('product:bom:JKT-01:1:30') }
  const bomLines: (Prisma.BomLineCreateManyInput & { id: string })[] = [
    {
      id: line.leather,
      styleId,
      revisionId,
      seq: 10,
      itemId: item.leather,
      placement: 'Outer shell',
      qty: '45.0000',
      uom: Uom.FT2,
      wastagePct: '12.0000',
      sizeDependent: true,
      colourDependent: true,
      ...stamp,
    },
    { id: line.lining, styleId, revisionId, seq: 20, itemId: item.lining, placement: 'Body lining', qty: '1.8000', uom: Uom.M, wastagePct: '5.0000', itemColourId: itemColour.liningGRY, ...stamp },
    { id: line.protector, styleId, revisionId, seq: 30, itemId: item.protector, placement: 'Shoulder pockets', qty: '2.0000', uom: Uom.PCS, ...stamp },
  ]
  const bomSizes: (Prisma.BomLineSizeCreateManyInput & { id: string })[] = SIZES.filter((size) => 'leatherFt2' in size).map((size) => ({
    id: id(`product:bom-size:JKT-01:1:10:${size.code}`),
    revisionId,
    bomLineId: line.leather,
    size: size.code,
    qty: 'leatherFt2' in size ? size.leatherFt2 : '0',
    ...stamp,
  }))
  const bomColours: (Prisma.BomLineColourCreateManyInput & { id: string })[] = [
    { id: id('product:bom-colour:JKT-01:1:10:BLK'), styleId, revisionId, bomLineId: line.leather, itemId: item.leather, colourwayId: colourway.BLK, itemColourId: itemColour.leatherBLK, ...stamp },
    { id: id('product:bom-colour:JKT-01:1:10:RED'), styleId, revisionId, bomLineId: line.leather, itemId: item.leather, colourwayId: colourway.RED, itemColourId: itemColour.leatherRED, ...stamp },
  ]
  const routing: (Prisma.RoutingOperationCreateManyInput & { id: string })[] = operations.map((op, index) => ({
    id: id(`product:routing:JKT-01:1:${op.code}`),
    styleId,
    revisionId,
    seq: (index + 1) * 10,
    operationId: op.id,
    code: op.code,
    name: op.name,
    nameI18n: op.nameI18n,
    workCentreKind: op.workCentreKind,
    standardMinutes: op.standardMinutes,
    departmentId: op.departmentId,
    ...stamp,
  }))

  await db.withScope({ audience: 'office', tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      for (const { id: rowId, ...data } of colours) await tx.colour.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of items) await tx.item.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of itemColours) await tx.itemColour.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      {
        const { id: rowId, ...data } = scale
        await tx.sizeScale.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      }
      for (const { id: rowId, ...data } of sizes) await tx.size.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      {
        const { id: rowId, ...data } = template
        await tx.measurementTemplate.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      }
      for (const { id: rowId, ...data } of points) await tx.measurementPoint.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      // owb-b1: the departments before the operations that name them.
      for (const { id: rowId, ...data } of departments) await tx.department.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of departmentDefaults) await tx.operation.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of operations) await tx.operation.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      {
        const { id: rowId, ...data } = style
        await tx.style.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      }
      for (const { id: rowId, ...data } of colourways) await tx.colourway.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of variants) await tx.variant.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })

      // A released revision's parts are frozen for every login: write them only while the revision is a draft.
      const existing = await tx.styleRevision.findUnique({ where: { id: revisionId }, select: { status: true } })
      if (existing && existing.status !== StyleRevisionStatus.DRAFT) return
      if (existing) await tx.styleRevision.update({ where: { id: revisionId }, data: revision, select: { id: true } })
      else await tx.styleRevision.create({ data: { id: revisionId, status: StyleRevisionStatus.DRAFT, ...revision }, select: { id: true } })
      for (const { id: rowId, ...data } of bomLines) await tx.bomLine.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of bomSizes) await tx.bomLineSize.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of bomColours) await tx.bomLineColour.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
      for (const { id: rowId, ...data } of routing) await tx.routingOperation.upsert({ where: { id: rowId }, create: { id: rowId, ...data }, update: data })
    }),
  )

  // ---- owb-pd2w (order workflow build, S4 schema wave "routes"): product types, ready-made routes, the molded knee slider.
  // Each row once (createMany … skipDuplicates): a ready-made route the office renamed or closed stays as it is.
  const typeId = (key: string): string => lastId(`product:type:${key}`)
  const productTypes: Prisma.ProductTypeProfileCreateManyInput[] = SEED_PRODUCT_TYPES.map((type) => ({
    id: typeId(type.key),
    companyId: null,
    code: type.code,
    name: type.name,
    nameI18n: { en: type.name, it: type.it },
    productType: ProductType.OTHER,
    ...stamp,
  }))
  const templateRowId = (key: string): string => lastId(`product:route-template:${key}`)
  const routeTemplates: Prisma.RouteTemplateCreateManyInput[] = SEED_ROUTE_TEMPLATES.map((template) => ({ id: templateRowId(template.key), companyId: null, name: template.name, ...stamp }))
  const routeTemplateSteps: Prisma.RouteTemplateStepCreateManyInput[] = SEED_ROUTE_TEMPLATES.flatMap((template) =>
    (template.departments as readonly number[]).map((number, index) => ({
      id: lastId(`product:route-template:${template.key}:${index + 1}`),
      templateId: templateRowId(template.key),
      seq: index + 1,
      departmentId: seedDepartmentId(namespace, number),
      ...stamp,
    })),
  )
  const oneScaleId = lastId('product:size-scale:ONE')
  const oneScale: Prisma.SizeScaleCreateManyInput = { id: oneScaleId, code: 'SEED-ONE', name: 'Seed one size', ...stamp }
  const oneSize: Prisma.SizeCreateManyInput = { id: lastId('product:size:ONE:ONE'), scaleId: oneScaleId, code: 'ONE', label: 'One size', seq: 1, ...stamp }
  const sliderId = lastId('product:style:KS-01')
  const slider: Prisma.StyleCreateManyInput = {
    id: sliderId,
    code: 'SEED-KS-01',
    name: 'Knee slider, molded',
    nameI18n: { en: 'Knee slider, molded', it: 'Saponetta stampata' },
    description: 'A made-up molded knee slider of our range: product design, injection molding, a quality check and packing, no pattern.',
    productType: ProductType.OTHER,
    productTypeProfileId: typeId('molded'),
    sizeScaleId: oneScaleId,
    sizes: ['ONE'],
    baseSize: 'ONE',
    ppeCategory: PpeCategory.NOT_PPE,
    status: StyleStatus.DRAFT,
    ...stamp,
  }
  const sliderRevisionId = lastId('product:revision:KS-01:1')
  const defaultOperationOf = (number: number): (typeof departmentDefaults)[number] => departmentDefaults.find((row) => row.departmentId === seedDepartmentId(namespace, number))!
  const sliderRouting: Prisma.RoutingOperationCreateManyInput[] = KNEE_SLIDER_ROUTE.map((step, index) => {
    const op = defaultOperationOf(step.department)
    return {
      id: lastId(`product:routing:KS-01:1:${index + 1}`),
      styleId: sliderId,
      revisionId: sliderRevisionId,
      seq: (index + 1) * 10,
      operationId: op.id,
      code: op.code,
      name: op.name,
      nameI18n: op.nameI18n,
      workCentreKind: op.workCentreKind,
      standardMinutes: step.minutes,
      departmentId: op.departmentId,
      ...stamp,
    }
  })

  await db.withScope({ audience: 'office', tenantId, actorId }, (client) =>
    client.$transaction(async (tx) => {
      await tx.productTypeProfile.createMany({ data: productTypes, skipDuplicates: true })
      await tx.routeTemplate.createMany({ data: routeTemplates, skipDuplicates: true })
      await tx.routeTemplateStep.createMany({ data: routeTemplateSteps, skipDuplicates: true })
      await tx.sizeScale.createMany({ data: [oneScale], skipDuplicates: true })
      await tx.size.createMany({ data: [oneSize], skipDuplicates: true })
      await tx.style.createMany({ data: [slider], skipDuplicates: true })
      // Its revision stays DRAFT here; once released, its route is frozen and left as it is.
      const existing = await tx.styleRevision.findUnique({ where: { id: sliderRevisionId }, select: { status: true } })
      if (existing && existing.status !== StyleRevisionStatus.DRAFT) return
      if (!existing) await tx.styleRevision.create({ data: { id: sliderRevisionId, styleId: sliderId, revision: 1, status: StyleRevisionStatus.DRAFT, changeNote: 'First revision: the molded route.', ...stamp }, select: { id: true } })
      await tx.routingOperation.createMany({ data: sliderRouting, skipDuplicates: true })
    }),
  )
  // ---- end owb-pd2w
  return { styleId, revisionId, colourwayIds: [colourway.BLK, colourway.RED], leatherId: item.leather, protectorId: item.protector }
}
