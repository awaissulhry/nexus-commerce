import type { Prisma } from '../src/generated/prisma/client'
import {
  AgreedPriceAskState,
  AgreedPriceState,
  BodyZone,
  BomSection,
  CertificateStatus,
  ItemKind,
  ItemTracking,
  MasterStatus,
  MaterialApproval,
  MeasurementSpecStatus,
  MeasurementValueSource,
  PartnerKind,
  PartyAddressKind,
  PartyContactRole,
  PartyKind,
  PartyRole,
  PartyStatus,
  PartyTaxMode,
  PointOfMeasureKind,
  PpeCategory,
  ProductType,
  StyleImageKind,
  StyleImageView,
  StyleLifecycle,
  StyleRevisionStatus,
  StyleStatus,
  Tannage,
  Uom,
  UserAudience,
  UserStatus,
  WorkCentreKind,
} from '../src/generated/prisma/enums'
import type { FactoryClient } from '../src/client'
import type { ProtoContext } from './_proto'

/**
 * 20-products — the data pack's PRODUCTS and PRICES (design/data-like-prototype-2026-12-02, BUILD-BRIEF step 4; lane S4, owr-s4-pack).
 * The prototype P = design/order-workflow-2026-11-25/prototype/js. Its made-up data, written additively through `ctx.put` (rule 1: every
 * row a `ctx.key` id; the Owner's rows only READ, by code or `ctx.base`), idempotent (found by its id: skipped, else created; rule 2), times relative to the run
 * (rule 3), in the order the database's guards allow (rule 4: a revision's routing and BOM while it is DRAFT, THEN released). The table of
 * what and why: build/notes/owr-s4-pack-table.md.
 *
 *   customers  Apex Moto Club (SEED-C5, DE), Volta Riders (SEED-C3, NL), Northline Track Days (SEED-C4, SE) — P core.js:103-106 (Seed
 *              Racing = the Owner's SEED-C1) — with their payment terms (P rec.js:156-161, S2's values), addresses, tax identity, ORDERS
 *              contact, and ONE buyer each (PARTNER, the customer-buyer role on its own party; no password, no session: their portal is
 *              OFF — the lead's yes: the author an AGREED price needs, AgreedPrice_value_check)
 *   plant      two A1 work centres (FINISHING: Patch & print + Product design; ASSEMBLY: Injection molding + Assembly) and a station on
 *              each on the pack's line:tilde (S5: a molded work order and a Patch & print step are releasable at A1; it only enables —
 *              nothing of the Owner's changes)
 *   products   P prod.js:26-29: the range (Touring jacket, Race gloves, Team hoodie, Team T-shirt; a DRAFT Rain over-jacket with no
 *              material and no CE class; an ARCHIVED Summer gloves 2024), the molded knee slider (P's own range: Design → Molding →
 *              Quality → Packing), and the customers' race suits — one per (customer, palette) as P makes them (7: Seed Racing's No. 8,
 *              19, 27, 3; Apex's No. 46 and No. 5; Volta's No. 5, a DRAFT: its order is only Sent) — codes ST-0001… as P's `prodNo`
 *   parts      sizes (P PROD_SIZES; a customer's suit is made to measure), a colour version each, SKUs, the leather choice (the Owner's
 *              SEED-OG-LEATHER), the BOM (P PROD_BOM) and the route minutes (P PROD_MIN) on revision 1, released by Olivia 40 days ago
 *   specs      FR-14 (R3 #16): revision 1's measurement spec, APPROVED by Olivia before the release — a value for every size of the
 *              style and every point (SPECS: the Owner's garment points; the gloves' and the slider's are the pack's own, POINTS). A
 *              made-to-measure suit has no sizes, so no spec (its rider's measures are the order line's profile). On a database where
 *              revision 1 is already released, nothing is added (a released revision is frozen: a fresh start writes it)
 *   pictures   FRONT and BACK of every product: the prototype's own drawing (files/s4, manifest-s4.json), SKETCH on its colour version
 *   certificates  for S2's 50-shipping (the quality release of a PPE garment names a VALID certificate that covers it): one each for
 *              the Race suit No. 8, the Touring jacket and the Race gloves, held by company A, valid from a year ago for 5 years
 *   prices     the agreed prices of 2027 (P core.js:253-263): 4 customers, steps 1 · 51 · 101 (Volta 1 · 21), ONE offer, ONE ask
 *   round 2    (GAPS-1 #7 #10 #14, 2026-12-03) Northline's hoodie and T-shirt prices in the pack's fabric Cotton (P-OG-FABRIC, a MATERIAL
 *              group: an agreed price names a material), Volta's cowhide race suit price; Apex's and Northline's requirements; DAP
 *              for Volta and Northline; ONE Seed Racing offer. On a database where round 1 ran, the two changes are moves from the
 *              old state (the parties' empty Incoterms rule; the teal suit's offer, said yes by Bianca)
 *
 * NOT written: the cost settings (a new labour rate would change the cost of the Owner's own products — his rates stay and cost the
 * pack's products too); tech pack pins, logos, PDFs and change asks (P starts with none).
 */

const LANE = 's4'
/** P's price year (core.js:254 `S.priceYear = 2027`): rounds 1–2 wrote it, and those rows stay (keys without a year). */
const YEAR = 2027
/** The price years the pack writes: P's 2027 and the run's own year (round 3, W1) — one year once they meet. */
const priceYears = (now: Date): readonly number[] => (now.getUTCFullYear() === YEAR ? [YEAR] : [YEAR, now.getUTCFullYear()])


// ---- the made-up data, P's ------------------------------------------------------------------------------------------------------

type Kind = 'suit' | 'jacket' | 'gloves' | 'hoodie' | 'tee' | 'part'
type Leather = 'COW' | 'KANGAROO' | null
/** The material of an agreed price: a leather of the Owner's SEED-OG-LEATHER, or the pack's fabric (P-OG-FABRIC, round 2). */
type Material = 'COW' | 'KANGAROO' | 'COTTON'

interface Customer {
  readonly key: string
  readonly first: string
  readonly code: string
  readonly name: string
  readonly country: string
  readonly language: string
  readonly terms: string
  readonly deposit: string | null
  readonly incoterm: string | null
  readonly street: string
  readonly city: string
  readonly vat: string
  readonly buyer: string
  /** P rec.js:156-161 CINFO reqs: the customer's requirements (round 2, GAPS-1 #10). */
  readonly requirements: readonly { readonly key: string; readonly kind: 'LABEL' | 'OTHER'; readonly words: string }[]
}

const CUSTOMERS: readonly Customer[] = [
  { key: 'party:apex', first: 'apex', code: 'SEED-C5', name: 'Apex Moto Club', country: 'DE', language: 'de', terms: 'terms:P-DEP50-BS', deposit: '50.00', incoterm: 'EXW', street: 'Beispielstraße 5 (made-up)', city: 'Beispielstadt', vat: 'DE000000005', buyer: 'Anja Becker', requirements: [{ key: 'req:apex:restricted', kind: 'OTHER', words: 'Restricted designs: named workers only' }] },
  { key: 'party:volta', first: 'volta', code: 'SEED-C3', name: 'Volta Riders', country: 'NL', language: 'en', terms: 'terms:P-DEP30-INV14', deposit: '30.00', incoterm: 'DAP', street: 'Voorbeeldstraat 3 (made-up)', city: 'Voorbeeldstad', vat: 'NL000000003B01', buyer: 'Vera de Vries', requirements: [] },
  { key: 'party:northline', first: 'northline', code: 'SEED-C4', name: 'Northline Track Days', country: 'SE', language: 'en', terms: 'terms:P-INV30', deposit: null, incoterm: 'DAP', street: 'Exempelgatan 4 (made-up)', city: 'Exempelstad', vat: 'SE000000000401', buyer: 'Nils Berg', requirements: [{ key: 'req:northline:labels', kind: 'LABEL', words: 'Size labels in Swedish' }] },
]

/** S2's values (P rec.js:156-161): `from` ORDER / BEFORE_SHIPPING / INVOICE, days after it. */
const TERMS: readonly { key: string; code: string; name: string; instalments: { sharePct: string; from: string; days: number }[] }[] = [
  { key: 'terms:P-DEP50-BS', code: 'P-DEP50-BS', name: '50 % with the order, 50 % before shipping', instalments: [{ sharePct: '50.0000', from: 'ORDER', days: 0 }, { sharePct: '50.0000', from: 'BEFORE_SHIPPING', days: 0 }] },
  { key: 'terms:P-DEP30-INV14', code: 'P-DEP30-INV14', name: '30 % with the order, 70 % 14 days after the invoice', instalments: [{ sharePct: '30.0000', from: 'ORDER', days: 0 }, { sharePct: '70.0000', from: 'INVOICE', days: 14 }] },
  { key: 'terms:P-INV30', code: 'P-INV30', name: '30 days after the invoice', instalments: [{ sharePct: '100.0000', from: 'INVOICE', days: 30 }] },
  { key: 'terms:P-DEP30-INV30', code: 'P-DEP30-INV30', name: '30 % with the order, 70 % 30 days after the invoice', instalments: [{ sharePct: '30.0000', from: 'ORDER', days: 0 }, { sharePct: '70.0000', from: 'INVOICE', days: 30 }] },
]

/** P PROD_SIZES (prod.js:13); the base is the 3rd. */
const SCALES = {
  suit: { key: 'scale:suit', code: 'P-SUIT-44-58', name: 'Suits 44–58', sizes: ['44', '46', '48', '50', '52', '54', '56', '58'] },
  letters: { key: 'scale:letters', code: 'P-LETTERS', name: 'Letters S–XXL', sizes: ['S', 'M', 'L', 'XL', 'XXL'] },
  gloves: { key: 'scale:gloves', code: 'P-GLOVES-8-11', name: 'Gloves 8–11', sizes: ['8', '9', '10', '11'] },
} as const

interface Product {
  /** The key without `style:` (BUILD-BRIEF § 3: style:<kind>-<palette>). */
  readonly key: string
  readonly code: string
  readonly name: string
  readonly kind: Kind
  readonly palette: string
  readonly colour: { readonly code: string; readonly name: string }
  /** The customer whose design it is (a party key, or SEED-C1 by code); null: the factory's range. */
  readonly customer: string | null
  readonly status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'
  readonly leather: Leather
  readonly ceClass: 'AAA' | 'AA' | null
}

const C1 = 'SEED-C1'
/** P prod.js:26-29, in P's order of `prodNo` (the range first, then each order's new design as the orders are read; the slider last). */
const PRODUCTS: readonly Product[] = [
  { key: 'jacket-jacketBlue', code: 'ST-0001', name: 'Touring jacket', kind: 'jacket', palette: 'jacketBlue', colour: { code: 'BLU', name: 'Blue' }, customer: null, status: 'ACTIVE', leather: 'COW', ceClass: 'AA' },
  { key: 'gloves', code: 'ST-0002', name: 'Race gloves', kind: 'gloves', palette: 'gloves', colour: { code: 'BKR', name: 'Black and red' }, customer: null, status: 'ACTIVE', leather: 'KANGAROO', ceClass: null },
  { key: 'hoodie', code: 'ST-0003', name: 'Team hoodie', kind: 'hoodie', palette: 'hoodie', colour: { code: 'SLA', name: 'Slate and amber' }, customer: null, status: 'ACTIVE', leather: null, ceClass: null },
  { key: 'tee', code: 'ST-0004', name: 'Team T-shirt', kind: 'tee', palette: 'tee', colour: { code: 'WHT', name: 'White and sky' }, customer: null, status: 'ACTIVE', leather: null, ceClass: null },
  { key: 'jacket-rain', code: 'ST-0005', name: 'Rain over-jacket', kind: 'jacket', palette: 'jacketBlue', colour: { code: 'BLU', name: 'Blue' }, customer: null, status: 'DRAFT', leather: null, ceClass: null },
  { key: 'gloves-2024', code: 'ST-0006', name: 'Summer gloves 2024', kind: 'gloves', palette: 'gloves', colour: { code: 'BKR', name: 'Black and red' }, customer: null, status: 'ARCHIVED', leather: 'COW', ceClass: null },
  { key: 'suit-blueWhite', code: 'ST-0007', name: 'Race suit No. 8', kind: 'suit', palette: 'blueWhite', colour: { code: 'BLW', name: 'Blue and white' }, customer: C1, status: 'ACTIVE', leather: 'COW', ceClass: 'AAA' },
  { key: 'suit-neon', code: 'ST-0008', name: 'Race suit No. 46', kind: 'suit', palette: 'neon', colour: { code: 'NEO', name: 'Neon yellow' }, customer: 'party:apex', status: 'ACTIVE', leather: 'KANGAROO', ceClass: 'AA' },
  { key: 'suit-orange', code: 'ST-0009', name: 'Race suit No. 5', kind: 'suit', palette: 'orange', colour: { code: 'ORG', name: 'Orange' }, customer: 'party:apex', status: 'ACTIVE', leather: 'COW', ceClass: 'AA' },
  { key: 'suit-teal', code: 'ST-0010', name: 'Race suit No. 19', kind: 'suit', palette: 'teal', colour: { code: 'TEA', name: 'Teal' }, customer: C1, status: 'ACTIVE', leather: 'KANGAROO', ceClass: 'AAA' },
  { key: 'suit-redBlack', code: 'ST-0011', name: 'Race suit No. 27', kind: 'suit', palette: 'redBlack', colour: { code: 'RDB', name: 'Red and black' }, customer: C1, status: 'ACTIVE', leather: 'KANGAROO', ceClass: 'AAA' },
  { key: 'suit-gold', code: 'ST-0012', name: 'Race suit No. 3', kind: 'suit', palette: 'gold', colour: { code: 'GLD', name: 'Gold' }, customer: C1, status: 'ACTIVE', leather: 'COW', ceClass: 'AAA' },
  { key: 'suit-orange-volta', code: 'ST-0013', name: 'Race suit No. 5', kind: 'suit', palette: 'orange', colour: { code: 'ORG', name: 'Orange' }, customer: 'party:volta', status: 'DRAFT', leather: null, ceClass: null },
  { key: 'slider', code: 'ST-0014', name: 'Knee slider', kind: 'part', palette: 'slider', colour: { code: 'BLK', name: 'Black' }, customer: null, status: 'ACTIVE', leather: null, ceClass: null },
]

/** The pack's materials (P PROD_BOM's words; a made-up unit price each; leather: Kangaroo +30 % over cowhide, P cost.js:13). */
const ITEMS: readonly { key: string; code: string; name: string; kind: ItemKind; uom: Uom; cost: string; leadDays: number; hide?: { species: string; minMm: string; maxMm: string } }[] = [
  { key: 'item:cowhide', code: 'P-LEA-COW', name: 'Cowhide 1.2 mm', kind: ItemKind.LEATHER, uom: Uom.M2, cost: '48.0000', leadDays: 21, hide: { species: 'cattle', minMm: '1.10', maxMm: '1.30' } },
  { key: 'item:kangaroo', code: 'P-LEA-KAN', name: 'Kangaroo 1.0 mm', kind: ItemKind.LEATHER, uom: Uom.M2, cost: '62.4000', leadDays: 21, hide: { species: 'kangaroo', minMm: '0.90', maxMm: '1.10' } },
  { key: 'item:stretch', code: 'P-TXT-STR', name: 'Stretch panels', kind: ItemKind.TEXTILE, uom: Uom.M2, cost: '12.0000', leadDays: 10 },
  { key: 'item:mesh-lining', code: 'P-LIN-MESH', name: 'Mesh lining', kind: ItemKind.LINING, uom: Uom.M, cost: '4.5000', leadDays: 10 },
  { key: 'item:protectors-full', code: 'P-PRO-FULL', name: 'Protectors: shoulders, elbows, hips, knees', kind: ItemKind.PROTECTOR, uom: Uom.SET, cost: '45.0000', leadDays: 14 },
  { key: 'item:protectors-jacket', code: 'P-PRO-JKT', name: 'Protectors: shoulders, elbows', kind: ItemKind.PROTECTOR, uom: Uom.SET, cost: '24.0000', leadDays: 14 },
  { key: 'item:zip', code: 'P-TRM-ZIP', name: 'Zip', kind: ItemKind.TRIM, uom: Uom.PCS, cost: '3.0000', leadDays: 10 },
  { key: 'item:knee-sliders', code: 'P-CMP-KS', name: 'Knee sliders', kind: ItemKind.COMPONENT, uom: Uom.PAIR, cost: '13.0000', leadDays: 14 },
  { key: 'item:thread-tape', code: 'P-THR-TAPE', name: 'Thread and tape', kind: ItemKind.THREAD, uom: Uom.SET, cost: '5.0000', leadDays: 5 },
  { key: 'item:ce-labels', code: 'P-LBL-CE', name: 'CE label and size label', kind: ItemKind.LABEL, uom: Uom.SET, cost: '5.0000', leadDays: 5 },
  { key: 'item:knuckle', code: 'P-PRO-KNU', name: 'Knuckle protector', kind: ItemKind.PROTECTOR, uom: Uom.PAIR, cost: '5.0000', leadDays: 14 },
  { key: 'item:glove-lining', code: 'P-LIN-GLV', name: 'Glove lining', kind: ItemKind.LINING, uom: Uom.M, cost: '10.0000', leadDays: 10 },
  { key: 'item:thread-labels', code: 'P-THR-LBL', name: 'Thread and labels', kind: ItemKind.THREAD, uom: Uom.SET, cost: '3.0000', leadDays: 5 },
  { key: 'item:fleece', code: 'P-TXT-FLC', name: 'Cotton fleece', kind: ItemKind.TEXTILE, uom: Uom.M, cost: '8.0000', leadDays: 10 },
  { key: 'item:rib', code: 'P-TXT-RIB', name: 'Rib', kind: ItemKind.TEXTILE, uom: Uom.M, cost: '6.0000', leadDays: 10 },
  { key: 'item:cord', code: 'P-TRM-CORD', name: 'Cord and eyelets', kind: ItemKind.TRIM, uom: Uom.SET, cost: '0.6000', leadDays: 5 },
  { key: 'item:print', code: 'P-CMP-PRT', name: 'Print or embroidery', kind: ItemKind.COMPONENT, uom: Uom.PCS, cost: '2.7000', leadDays: 5 },
  { key: 'item:jersey', code: 'P-TXT-JER', name: 'Cotton jersey', kind: ItemKind.TEXTILE, uom: Uom.M, cost: '3.0000', leadDays: 10 },
  { key: 'item:compound', code: 'P-CMP-TPU', name: 'Slider compound (TPU)', kind: ItemKind.COMPONENT, uom: Uom.KG, cost: '9.0000', leadDays: 14 },
  { key: 'item:hook-loop', code: 'P-TRM-HOOK', name: 'Hook-and-loop patch', kind: ItemKind.TRIM, uom: Uom.PCS, cost: '0.4000', leadDays: 5 },
]

/** P PROD_BOM (prod.js:16-17) as lines: [item key or 'leather', qty, section]; the leather line follows the product's leather. */
const BOMS: Readonly<Record<Kind, readonly (readonly [string, string, BomSection])[]>> = {
  suit: [['leather', '3.2000', BomSection.SHELL], ['item:stretch', '0.6000', BomSection.SHELL], ['item:mesh-lining', '2.4000', BomSection.LINING], ['item:protectors-full', '1.0000', BomSection.PROTECTION], ['item:zip', '3.0000', BomSection.TRIMS], ['item:knee-sliders', '1.0000', BomSection.PROTECTION], ['item:thread-tape', '1.0000', BomSection.THREAD], ['item:ce-labels', '1.0000', BomSection.LABELS]],
  jacket: [['leather', '2.1000', BomSection.SHELL], ['item:mesh-lining', '1.6000', BomSection.LINING], ['item:protectors-jacket', '1.0000', BomSection.PROTECTION], ['item:zip', '2.0000', BomSection.TRIMS], ['item:thread-tape', '1.0000', BomSection.THREAD], ['item:ce-labels', '1.0000', BomSection.LABELS]],
  gloves: [['leather', '0.2500', BomSection.SHELL], ['item:knuckle', '1.0000', BomSection.PROTECTION], ['item:glove-lining', '0.2000', BomSection.LINING], ['item:thread-labels', '1.0000', BomSection.THREAD]],
  hoodie: [['item:fleece', '1.6000', BomSection.SHELL], ['item:rib', '0.3000', BomSection.SHELL], ['item:cord', '1.0000', BomSection.TRIMS], ['item:print', '1.0000', BomSection.OTHER], ['item:thread-labels', '1.0000', BomSection.THREAD]],
  tee: [['item:jersey', '1.1000', BomSection.SHELL], ['item:rib', '0.1000', BomSection.SHELL], ['item:print', '1.0000', BomSection.OTHER], ['item:thread-labels', '1.0000', BomSection.THREAD]],
  part: [['item:compound', '0.0800', BomSection.SHELL], ['item:hook-loop', '1.0000', BomSection.TRIMS]],
}
/** P bomWaste (mat.js:17): leather 12 %, stretch / lining / fleece / jersey / rib / mesh 6 %, compound 4 %, else 0. */
const WASTE: Readonly<Record<string, string>> = { leather: '12.0000', 'item:stretch': '6.0000', 'item:mesh-lining': '6.0000', 'item:glove-lining': '6.0000', 'item:fleece': '6.0000', 'item:rib': '6.0000', 'item:jersey': '6.0000', 'item:compound': '4.0000' }

/** P's routes (prod.js:241 ROUTE_TPL) by department number, and its minutes (prod.js:18 PROD_MIN; design 4, molding 6: prod.js:240). */
const ROUTES: Readonly<Record<Kind, readonly (readonly [number, string])[]>> = {
  suit: [[1, '45'], [2, '70'], [3, '120'], [4, '240'], [5, '30'], [6, '15']],
  jacket: [[1, '30'], [2, '45'], [3, '60'], [4, '150'], [5, '20'], [6, '10']],
  gloves: [[1, '10'], [2, '15'], [3, '10'], [4, '45'], [5, '8'], [6, '4']],
  hoodie: [[2, '6'], [3, '5'], [4, '22'], [5, '3'], [6, '2']],
  tee: [[2, '3'], [3, '4'], [4, '9'], [5, '2'], [6, '1']],
  part: [[7, '4'], [8, '6'], [5, '3'], [6, '1']],
}

/**
 * FR-14 (R3 #16): what revision 1's measurement spec measures, per kind — the point (a garment point's code), its value at the style's
 * base size, the step from one size to the next and the tolerance either way (cm). Made-up numbers.
 */
const SPECS: Readonly<Record<Kind, readonly { readonly point: string; readonly base: number; readonly step: number; readonly tolerance: string }[]>> = {
  suit: [{ point: 'CHEST_W', base: 52, step: 1, tolerance: '1.00' }, { point: 'BACK_LEN', base: 74, step: 1, tolerance: '1.00' }, { point: 'SLEEVE_LEN', base: 62, step: 1, tolerance: '1.00' }],
  jacket: [{ point: 'CHEST_W', base: 56, step: 2, tolerance: '1.00' }, { point: 'BACK_LEN', base: 72, step: 1.5, tolerance: '1.00' }, { point: 'SLEEVE_LEN', base: 64, step: 1.5, tolerance: '1.00' }],
  hoodie: [{ point: 'CHEST_W', base: 56, step: 3, tolerance: '1.00' }, { point: 'BACK_LEN', base: 70, step: 2, tolerance: '1.00' }, { point: 'SLEEVE_LEN', base: 63, step: 1.5, tolerance: '1.00' }],
  tee: [{ point: 'CHEST_W', base: 53, step: 3, tolerance: '1.00' }, { point: 'BACK_LEN', base: 72, step: 2, tolerance: '1.00' }, { point: 'SLEEVE_LEN', base: 21, step: 1, tolerance: '1.00' }],
  gloves: [{ point: 'P-PALM_W', base: 9.5, step: 0.5, tolerance: '0.30' }, { point: 'P-GLOVE_LEN', base: 26, step: 1, tolerance: '0.50' }],
  part: [{ point: 'P-SLIDER_L', base: 16, step: 0, tolerance: '0.20' }, { point: 'P-SLIDER_W', base: 11, step: 0, tolerance: '0.20' }],
}
/** FR-14: the garment points the Owner's library lacks (it holds the jacket's and the trousers'): the gloves' and the knee slider's. */
const POINTS: readonly { readonly key: string; readonly code: string; readonly it: string; readonly en: string; readonly zone: BodyZone; readonly tolerance: string; readonly howTo: string }[] = [
  { key: 'pom:palm-w', code: 'P-PALM_W', it: 'Larghezza palmo', en: 'Palm width', zone: BodyZone.ARMS, tolerance: '0.30', howTo: 'Lay the glove flat, palm up; measure straight across the palm below the fingers.' },
  { key: 'pom:glove-len', code: 'P-GLOVE_LEN', it: 'Lunghezza guanto', en: 'Glove length', zone: BodyZone.ARMS, tolerance: '0.50', howTo: 'From the tip of the middle finger to the edge of the cuff.' },
  { key: 'pom:slider-l', code: 'P-SLIDER_L', it: 'Lunghezza saponetta', en: 'Slider length', zone: BodyZone.LEGS, tolerance: '0.20', howTo: 'The longest straight line across the slider, laid flat.' },
  { key: 'pom:slider-w', code: 'P-SLIDER_W', it: 'Larghezza saponetta', en: 'Slider width', zone: BodyZone.LEGS, tolerance: '0.20', howTo: 'Straight across the slider at right angles to its length, at the widest place.' },
]

/** P S.plist (core.js:253-263): per customer, its steps (fromQty) and rows — [product key, leather, prices by step, the offer's step]. */
const PRICES: readonly { customer: string; steps: readonly number[]; rows: readonly { product: string; leather: Material; prices: readonly string[]; offerAt?: number }[] }[] = [
  {
    customer: C1,
    steps: [1, 51, 101],
    rows: [
      // P has ONE offer (suit Kangaroo from 101): the redBlack suit carries it; the teal suit's price is agreed (GAPS-1 #14).
      { product: 'suit-teal', leather: 'KANGAROO', prices: ['560', '540', '520'] },
      { product: 'suit-redBlack', leather: 'KANGAROO', prices: ['560', '540', '520'], offerAt: 101 },
      { product: 'suit-blueWhite', leather: 'COW', prices: ['520', '500', '480'] },
      { product: 'suit-gold', leather: 'COW', prices: ['520', '500', '480'] },
      { product: 'jacket-jacketBlue', leather: 'COW', prices: ['210', '200', '190'] },
      { product: 'gloves', leather: 'KANGAROO', prices: ['45', '42', '40'] },
    ],
  },
  {
    customer: 'party:apex',
    steps: [1, 51, 101],
    rows: [
      { product: 'suit-neon', leather: 'KANGAROO', prices: ['580', '560', '540'] },
      { product: 'suit-orange', leather: 'COW', prices: ['520', '500', '480'] },
      { product: 'gloves', leather: 'KANGAROO', prices: ['45', '42', '40'] },
    ],
  },
  {
    customer: 'party:volta',
    steps: [1, 21],
    rows: [
      // P core.js:262: Volta's race suit in cowhide — its own design (the draft No. 5; P's list is per product and material).
      { product: 'suit-orange-volta', leather: 'COW', prices: ['530', '510'] },
      { product: 'jacket-jacketBlue', leather: 'COW', prices: ['210', '200'] },
    ],
  },
  // P core.js:263 (`leather: ''`): an agreed price is per product AND material (AgreedPrice.materialValueId), so the hoodie and the
  // T-shirt offer the pack's one fabric, Cotton (P-OG-FABRIC), and are priced in it (GAPS-1 #7).
  {
    customer: 'party:northline',
    steps: [1, 51, 101],
    rows: [
      { product: 'hoodie', leather: 'COTTON', prices: ['28', '26', '24'] },
      { product: 'tee', leather: 'COTTON', prices: ['14', '13', '12'] },
    ],
  },
]

/** The certificates S2 needs (one per style; every colour version and size; the suit also made to measure). */
const CERTIFICATES: readonly { product: string; standard: string; ppeClass: string | null; madeToMeasure: boolean }[] = [
  { product: 'suit-blueWhite', standard: 'EN 17092-2:2020', ppeClass: 'AAA', madeToMeasure: true },
  { product: 'jacket-jacketBlue', standard: 'EN 17092-3:2020', ppeClass: 'AA', madeToMeasure: false },
  { product: 'gloves', standard: 'EN 13594:2015', ppeClass: null, madeToMeasure: false },
]
const DAY_MS = 24 * 60 * 60 * 1000
/** A @db.Date value: the UTC day of `at`. */
const dateOnly = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))

// ---- the run ----------------------------------------------------------------------------------------------------------------------

export async function run(ctx: ProtoContext): Promise<void> {
  const owner = await ctx.inTenant((db) => db.user.findFirst({ where: { email: 'ot.owner@example.com' }, select: { id: true } }))
  const bianca = await ctx.inTenant((db) => db.user.findFirst({ where: { email: 'ot.brand@example.com' }, select: { id: true } }))
  if (!owner || !bianca) throw new Error('20-products: the Owner\'s ot.owner / ot.brand people are not there (the base seed first).')
  const olivia = owner.id
  const dina = ctx.key('person:dina') // 10-people's
  const released = ctx.ago({ days: 40 })
  const drafted = ctx.ago({ days: 2 })
  let ask: { partyId: string; materialValueId: string } | null = null

  await ctx.inTenant(async (db) => {
    const c1 = await db.party.findFirst({ where: { code: C1 }, select: { id: true } })
    if (!c1) throw new Error('20-products: the Owner\'s SEED-C1 is not there.')
    const partyOf = (customer: string): string => (customer === C1 ? c1.id : ctx.key(customer))

    // ---- 1. payment terms, customers, their buyers --------------------------------------------------------------------------
    for (const terms of TERMS) {
      await ctx.put(db, 'PaymentTerms', terms.key, (id) => db.paymentTerms.create({ data: { id, code: terms.code, name: terms.name, method: 'MP05', instalments: terms.instalments as unknown as Prisma.InputJsonValue, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }),
      )
    }
    const buyerRole = await db.role.findFirst({ where: { key: 'customer-buyer' }, select: { id: true } })
    if (!buyerRole) throw new Error('20-products: the customer-buyer role is not there.')
    for (const customer of CUSTOMERS) {
      const partyId = ctx.key(customer.key)
      await ctx.put(db, 'Party', customer.key, (id) => db.party.create({ data: { id, code: customer.code, kind: PartyKind.ORGANISATION, roles: [PartyRole.CUSTOMER, PartyRole.BRAND], legalName: customer.name, tradeName: customer.name, status: PartyStatus.ACTIVE, country: customer.country, currency: 'EUR', language: customer.language, paymentTermsId: ctx.key(customer.terms), defaultDepositPct: customer.deposit, incoterm: customer.incoterm, internalNote: 'Made-up test data (the data pack).', createdAt: released, updatedAt: released, createdById: olivia }, select: { id: true } }),
      )
      // Round 2 (GAPS-1 #10): a party round 1 wrote without its Incoterms rule takes it — a move only from the state it leaves.
      if (customer.incoterm) await db.party.updateMany({ where: { id: partyId, incoterm: null }, data: { incoterm: customer.incoterm, version: { increment: 1 }, updatedAt: ctx.now } })
      // Round 3 (finish walk W16): a customer that orders its OWN designs is a brand too (as the Owner's SEED-C1): "A new product › Who it
      // is for" and a product's brand take BRAND parties only (product/styles/store.ts:555). A move only from the round-1 roles.
      await db.party.updateMany({ where: { id: partyId, roles: { equals: [PartyRole.CUSTOMER] } }, data: { roles: [PartyRole.CUSTOMER, PartyRole.BRAND], version: { increment: 1 }, updatedAt: ctx.now } })
      for (const requirement of customer.requirements) {
        await ctx.put(db, 'CustomerRequirement', requirement.key, (id) =>
          db.customerRequirement.create({ data: { id, partyId, companyId: ctx.companyA, kind: requirement.kind, words: requirement.words, appliesAt: ['ORDER'], createdAt: released, updatedAt: released, createdById: olivia }, select: { id: true } }),
        )
      }
      const address = (kinds: PartyAddressKind[], line2: string) => ({ partyId, kinds, name: customer.name, line1: customer.street, line2, postalCode: '00000', city: customer.city, country: customer.country, isDefaultBillTo: kinds.includes(PartyAddressKind.BILL_TO), isDefaultShipTo: kinds.includes(PartyAddressKind.SHIP_TO), status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released })
      await ctx.put(db, 'PartyAddress', `addr:${customer.first}:bill`, (id) => db.partyAddress.create({ data: { id, ...address([PartyAddressKind.REGISTERED, PartyAddressKind.BILL_TO], 'Office (made-up)') }, select: { id: true } }))
      await ctx.put(db, 'PartyAddress', `addr:${customer.first}:ship`, (id) => db.partyAddress.create({ data: { id, ...address([PartyAddressKind.SHIP_TO], 'Team garage (made-up)') }, select: { id: true } }))
      await ctx.put(db, 'PartyTaxIdentity', `tax:${customer.first}`, (id) => db.partyTaxIdentity.create({ data: { id, partyId, country: customer.country, taxMode: PartyTaxMode.EU_B2B, vatNumber: customer.vat, validFrom: released, createdAt: released, updatedAt: released }, select: { id: true } }),
      )
      await ctx.put(db, 'PartyContact', `contact:${customer.first}`, (id) => db.partyContact.create({ data: { id, partyId, name: `${customer.name} order desk`, email: `orders.${customer.first}@example.com`, roles: [PartyContactRole.ORDERS], language: customer.language, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }),
      )
      // The author of its AGREED prices (AgreedPrice_value_check): a PARTNER person of the party; no password, no session — its portal is OFF.
      const buyerId = ctx.key(`person:${customer.first}-buyer`)
      await ctx.put(db, 'User', `person:${customer.first}-buyer`, (id) => db.user.create({ data: { id, email: `buyer.${customer.first}@example.com`, displayName: customer.buyer, locale: customer.language, status: UserStatus.ACTIVE, audience: UserAudience.PARTNER, partyId, partnerKind: PartnerKind.CUSTOMER, createdAt: released, updatedAt: released }, select: { id: true } }),
      )
      await ctx.put(db, 'RoleAssignment', `assignment:${customer.first}-buyer`, (id) => db.roleAssignment.create({ data: { id, userId: buyerId, roleId: buyerRole.id, allCompanies: true, companyIds: [], siteIds: [], partyIds: [partyId], validFrom: released, grantedById: olivia, createdAt: released }, select: { id: true } }),
      )
    }

    // ---- 2. plant: two A1 work centres and a station on each (on the pack's line:tilde) ---------------------------------------
    for (const [key, code, name, kind] of [
      ['wc:a1:finishing', 'FIN', 'Patch & print and design', WorkCentreKind.FINISHING],
      ['wc:a1:assembly', 'ASM', 'Molding and assembly', WorkCentreKind.ASSEMBLY],
    ] as const) {
      await ctx.put(db, 'WorkCentre', key, (id) => db.workCentre.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, code, name, kind, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }))
    }
    for (const [key, code, name, centre] of [
      ['station:a1:finishing', 'FIN-01', 'Patch & print and design 1', 'wc:a1:finishing'],
      ['station:a1:assembly', 'ASM-01', 'Molding and assembly 1', 'wc:a1:assembly'],
    ] as const) {
      await ctx.put(db, 'Station', key, (id) => db.station.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, lineId: ctx.key('line:tilde'), workCentreId: ctx.key(centre), code, name, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }))
    }

    // ---- 3. size scales, product types, materials ----------------------------------------------------------------------------
    for (const scale of Object.values(SCALES)) {
      await ctx.put(db, 'SizeScale', scale.key, (id) => db.sizeScale.create({ data: { id, code: scale.code, name: scale.name, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }))
      for (const [seq, code] of scale.sizes.entries()) {
        await ctx.put(db, 'Size', `${scale.key}:${code}`, (id) => db.size.create({ data: { id, scaleId: ctx.key(scale.key), code, label: code, seq, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }))
      }
    }
    const oneScale = await db.sizeScale.findFirst({ where: { code: 'SEED-ONE' }, select: { id: true } })
    if (!oneScale) throw new Error('20-products: the Owner\'s SEED-ONE size scale is not there.')
    const profileByCode = async (code: string) => (await db.productTypeProfile.findFirst({ where: { code }, select: { id: true } }))?.id ?? null
    for (const [key, code, name, productType, ppeStandard] of [
      ['type:suit', 'P-PT-SUIT', 'Race suit', ProductType.SUIT, 'EN 17092-2:2020'],
      ['type:gloves', 'P-PT-GLOVES', 'Gloves', ProductType.GLOVES, 'EN 13594:2015'],
    ] as const) {
      await ctx.put(db, 'ProductTypeProfile', key, (id) => db.productTypeProfile.create({ data: { id, code, name, productType, defaultPpeCategory: PpeCategory.CATEGORY_II, defaultPpeStandard: ppeStandard, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released }, select: { id: true } }),
      )
    }
    const profiles: Readonly<Record<Kind, string | null>> = {
      suit: ctx.key('type:suit'),
      gloves: ctx.key('type:gloves'),
      jacket: await profileByCode('SEED-PT-JKT-TOUR'),
      hoodie: await profileByCode('SEED-PT-HOODIE'),
      tee: await profileByCode('SEED-PT-TSHIRT'),
      part: await profileByCode('SEED-PT-MOLDED'),
    }
    for (const item of ITEMS) {
      // Round 2 (S5's cut logs need hides): a leather is tracked hide by hide, with the leather facts of the Owner's SEED-LEA-110
      // (chrome tanned, Cr VI tested against 3 mg/kg, its species and thickness range).
      const hide = item.hide ? { tracking: ItemTracking.HIDE, animalSpecies: item.hide.species, tannage: Tannage.CHROME, thicknessMinMm: item.hide.minMm, thicknessMaxMm: item.hide.maxMm, requiresCrViTest: true, crViLimitMgKg: '3.000' } : {}
      await ctx.put(db, 'Item', item.key, (id) => db.item.create({ data: { id, code: item.code, name: item.name, kind: item.kind, baseUom: item.uom, purchaseUom: item.uom, consumptionUom: item.uom, standardCost: item.cost, currency: 'EUR', leadTimeDays: item.leadDays, animalOrigin: item.kind === ItemKind.LEATHER, approval: MaterialApproval.APPROVED, approvedAt: released, approvedById: olivia, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released, ...hide }, select: { id: true } }))
      // Where round 1 made it untracked: a move only from NONE (a pack row; the pack holds no stock of it before 40-floor).
      if (item.hide) await db.item.updateMany({ where: { id: ctx.key(item.key), tracking: ItemTracking.NONE }, data: { ...hide, version: { increment: 1 }, updatedAt: ctx.now } })
    }

    // ---- 4. the leather choice (the Owner's group), the department default operations ----------------------------------------
    const leatherGroup = await db.optionGroup.findFirst({ where: { code: 'SEED-OG-LEATHER' }, select: { id: true } })
    if (!leatherGroup) throw new Error('20-products: the Owner\'s SEED-OG-LEATHER is not there.')
    const leatherValues = new Map((await db.optionValue.findMany({ where: { groupId: leatherGroup.id }, select: { id: true, code: true } })).map((row) => [row.code, row.id]))
    // Round 2 (GAPS-1 #7): the pack's fabric — a MATERIAL group (the agreed price's rule: a value of a MATERIAL group the style offers)
    // with one value, Cotton, offered by the hoodie and the T-shirt (optional: 0 to 1 picks).
    await ctx.put(db, 'OptionGroup', 'og:fabric', (id) =>
      db.optionGroup.create({ data: { id, code: 'P-OG-FABRIC', name: 'Fabric', kind: 'SINGLE', minPicks: 0, maxPicks: 1, takes: 'MATERIAL', status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released, createdById: olivia }, select: { id: true } }),
    )
    await ctx.put(db, 'OptionValue', 'ov:fabric:cotton', (id) =>
      db.optionValue.create({ data: { id, groupId: ctx.key('og:fabric'), code: 'COTTON', name: 'Cotton', seq: 0, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released, createdById: olivia }, select: { id: true } }),
    )
    const leatherValue = (material: Material): string => {
      if (material === 'COTTON') return ctx.key('ov:fabric:cotton')
      const value = leatherValues.get(material)
      if (!value) throw new Error(`20-products: SEED-OG-LEATHER has no ${material}.`)
      return value
    }
    const operations = new Map(
      (await db.operation.findMany({ where: { code: { in: ['DEPT-1', 'DEPT-2', 'DEPT-3', 'DEPT-4', 'DEPT-5', 'DEPT-6', 'DEPT-7', 'DEPT-8'] } }, select: { id: true, code: true, name: true, nameI18n: true, workCentreKind: true, departmentId: true } })).map((row) => [row.code, row]),
    )

    // ---- 4b. FR-14: the garment points the specs measure — the Owner's (read by code), the pack's own for the gloves and the slider
    for (const point of POINTS) {
      await ctx.put(db, 'PointOfMeasure', point.key, (id) =>
        db.pointOfMeasure.create({ data: { id, code: point.code, name: point.en, nameI18n: { it: point.it, en: point.en }, howTo: point.howTo, kind: PointOfMeasureKind.GARMENT, bodyZone: point.zone, defaultTolerance: point.tolerance, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released, createdById: olivia }, select: { id: true } }),
      )
    }
    const pointCodes = [...new Set(Object.values(SPECS).flatMap((rows) => rows.map((row) => row.point)))]
    const points = new Map((await db.pointOfMeasure.findMany({ where: { code: { in: pointCodes }, kind: PointOfMeasureKind.GARMENT }, select: { id: true, code: true } })).map((row) => [row.code, row.id] as const))
    for (const code of pointCodes) if (!points.has(code)) throw new Error(`20-products: the garment point of measure ${code} is not there (the Owner's library or POINTS).`)

    // ---- 5. the products ------------------------------------------------------------------------------------------------------
    for (const product of PRODUCTS) {
      await writeProduct(ctx, db, product, { olivia, dina, released, drafted, partyOf, profile: profiles[product.kind], oneScale: oneScale.id, leatherGroup: leatherGroup.id, fabricGroup: ctx.key('og:fabric'), operations, points })
    }

    // ---- 5b. the certificates S2's released garments need (the release's certificate gate, 202610317901) ----------------------
    const validFrom = dateOnly(ctx.ago({ days: 365 }))
    const validTo = dateOnly(new Date(ctx.now.getTime() + 4 * 365 * DAY_MS)) // inside 5 years of validFrom (Certificate_guard)
    for (const [index, { product, standard, ppeClass, madeToMeasure }] of CERTIFICATES.entries()) {
      const styleId = ctx.key(`style:${product}`)
      const code = PRODUCTS.find((entry) => entry.key === product)!.code
      await ctx.put(db, 'Certificate', `cert:${product}`, (id) =>
        db.certificate.create({
          data: { id, companyId: ctx.companyA, standard, ppeClass, number: `P-CERT-${String(index + 1).padStart(4, '0')}`, notifiedBodyName: 'Made-up Notified Body', notifiedBodyNumber: '0000', modelReference: code, validFrom, validTo, status: CertificateStatus.VALID, statusChangedAt: released, note: 'Made-up test data (the data pack).', createdAt: released, updatedAt: released, createdById: olivia },
          select: { id: true },
        }),
      )
      await ctx.put(db, 'CertificateCoverage', `cert:${product}:coverage`, (id) =>
        db.certificateCoverage.create({ data: { id, certificateId: ctx.key(`cert:${product}`), styleId, allowsMadeToMeasure: madeToMeasure, status: MasterStatus.ACTIVE, createdAt: released, updatedAt: released, createdById: olivia }, select: { id: true } }),
      )
    }

    // ---- 6. the agreed prices and the one ask ---------------------------------------------------------------------------------
    // Round 3 (finish walk W1, the lead 2026-12-03): every read takes the agreed prices of the DAY's year or older (pricing/agreed-cells.ts:58,
    // portal.ts:56), so P's 2027 prices stay unseen until 2027. They are written for the RUN's year too (rule 3), with ids that carry the
    // year (a second apply adds them); the 2027 rows of rounds 1–2 stay, under their own keys. In 2027 the two are one.
    for (const year of priceYears(ctx.now)) {
      const keyed = year !== YEAR // the round-1 keys have no year
      for (const sheet of PRICES) {
        const partyId = partyOf(sheet.customer)
        const who = sheet.customer === C1 ? 'c1' : sheet.customer.replace('party:', '')
        const agreedBy = sheet.customer === C1 ? bianca.id : ctx.key(`person:${who}-buyer`)
        const stepIds = new Map<number, string>()
        for (const [seq, fromQty] of sheet.steps.entries()) {
          if (sheet.customer === C1) {
            // The Owner's own steps of that year (1 · 51 · 101 = P's breaks), read by their natural key; for a year he has none, the pack's.
            const step = await db.agreedPriceStep.findFirst({ where: { partyId, year, fromQty }, select: { id: true } })
            if (step) {
              stepIds.set(fromQty, step.id)
              continue
            }
            if (!keyed) throw new Error(`20-products: SEED-C1 has no ${year} step from ${fromQty}.`)
          }
          const key = keyed ? `step:${who}:${year}:${fromQty}` : `step:${who}:${fromQty}`
          await ctx.put(db, 'AgreedPriceStep', key, (id) => db.agreedPriceStep.create({ data: { id, partyId, year, fromQty, seq, createdAt: ctx.ago({ days: 20 }), updatedAt: ctx.ago({ days: 20 }), createdById: olivia }, select: { id: true } }))
          stepIds.set(fromQty, ctx.key(key))
        }
        for (const row of sheet.rows) {
          for (const [index, fromQty] of sheet.steps.entries()) {
            const offer = row.offerAt === fromQty
            const key = `agreed:${sheet.customer.replace('party:', '')}:${row.product}:${row.leather}:${keyed ? `${year}:` : ''}${fromQty}`
            await ctx.put(db, 'AgreedPrice', key, (id) =>
              db.agreedPrice.create({
                data: {
                  id,
                  companyId: ctx.companyA,
                  partyId,
                  year,
                  styleId: ctx.key(`style:${row.product}`),
                  materialValueId: leatherValue(row.leather),
                  stepId: stepIds.get(fromQty)!,
                  unitPrice: row.prices[index]!,
                  currency: 'EUR',
                  state: offer ? AgreedPriceState.OFFER : AgreedPriceState.AGREED,
                  offeredAt: ctx.ago({ days: 20 }),
                  offeredById: olivia,
                  agreedAt: offer ? null : ctx.ago({ days: 18 }),
                  agreedById: offer ? null : agreedBy,
                  createdAt: ctx.ago({ days: 20 }),
                  updatedAt: offer ? ctx.ago({ days: 20 }) : ctx.ago({ days: 18 }),
                },
                select: { id: true },
              }),
            )
          }
        }
      }
    }
    ask = { partyId: c1.id, materialValueId: leatherValue('KANGAROO') }
  }, olivia)

  // P core.js:259: Bianca asks for the gloves in Kangaroo from 101 pieces, wishing 38 (90 minutes ago) — on the Owner's own step. An ask is
  // the customer's own act: written in Bianca's portal scope, as the base seed writes its ask (seed/agreed-prices.ts `asBuyer`).
  const { partyId, materialValueId } = ask!
  await ctx.db.withScope({ audience: 'partner', tenantId: ctx.tenantId, actorId: bianca.id, partyId }, async (db) => {
    // Round 3 (W1): the ask stands on each price year's sheet (the run's year: its own key).
    for (const year of priceYears(ctx.now)) {
      const from101 = await db.agreedPriceStep.findFirst({ where: { partyId, year, fromQty: 101 }, select: { id: true } })
      if (!from101) throw new Error(`20-products: SEED-C1 has no ${year} step from 101.`)
      await ctx.put(db, 'AgreedPriceAsk', year === YEAR ? 'ask:c1:gloves' : `ask:c1:gloves:${year}`, (id) => db.agreedPriceAsk.create({ data: { id, partyId, year, styleId: ctx.key('style:gloves'), materialValueId, stepId: from101.id, wish: '38.000000', askedById: bianca.id, askedAt: ctx.ago({ minutes: 90 }), state: AgreedPriceAskState.OPEN, createdAt: ctx.ago({ minutes: 90 }), updatedAt: ctx.ago({ minutes: 90 }) }, select: { id: true } }),
      )
    }
    // Round 2 (GAPS-1 #14): P has ONE offer for Seed Racing. Round 1 also offered the teal suit from 101: Bianca says yes to it (the
    // customer's own act, her portal scope; a move only from OFFER).
    await db.agreedPrice.updateMany({
      where: { id: ctx.key('agreed:SEED-C1:suit-teal:KANGAROO:101'), state: AgreedPriceState.OFFER },
      data: { state: AgreedPriceState.AGREED, agreedAt: ctx.ago({ days: 18 }), agreedById: bianca.id, version: { increment: 1 }, updatedAt: ctx.ago({ days: 18 }) },
    })
  })
}

interface ProductFacts {
  readonly olivia: string
  readonly dina: string
  readonly released: Date
  readonly drafted: Date
  readonly partyOf: (customer: string) => string
  readonly profile: string | null
  readonly oneScale: string
  readonly leatherGroup: string
  readonly fabricGroup: string
  readonly operations: ReadonlyMap<string, { id: string; code: string; name: string; nameI18n: Prisma.JsonValue; workCentreKind: WorkCentreKind; departmentId: string | null }>
  /** FR-14: the garment points of SPECS, by code. */
  readonly points: ReadonlyMap<string, string>
}

/** One product: the style, revision 1 (its routing, BOM and approved spec while DRAFT, then released unless it stays a draft), its colour version and SKUs, its leather choice, its FRONT / BACK pictures. */
async function writeProduct(ctx: ProtoContext, db: FactoryClient, product: Product, facts: ProductFacts): Promise<void> {
  const styleKey = `style:${product.key}`
  const styleId = ctx.key(styleKey)
  const draft = product.status === 'DRAFT'
  const madeToMeasure = product.kind === 'suit' && product.customer !== null
  const scale = product.kind === 'suit' ? SCALES.suit : product.kind === 'gloves' ? SCALES.gloves : product.kind === 'part' ? null : SCALES.letters
  const sizes = product.kind === 'part' ? ['ONE'] : madeToMeasure ? [] : [...(scale?.sizes ?? [])]
  const base = product.kind === 'part' ? 'ONE' : sizes[2] ?? null
  const at = draft ? facts.drafted : facts.released
  const by = draft ? facts.dina : facts.olivia
  const protective = product.kind === 'suit' || product.kind === 'jacket' || product.kind === 'gloves'
  const ppeStandard = !protective || draft ? null : product.kind === 'gloves' ? 'EN 13594:2015' : product.ceClass === 'AAA' ? 'EN 17092-2:2020' : 'EN 17092-3:2020'
  const productType = product.kind === 'suit' ? ProductType.SUIT : product.kind === 'jacket' ? ProductType.JACKET : product.kind === 'gloves' ? ProductType.GLOVES : ProductType.OTHER

  await ctx.put(db, 'Style', styleKey, (id) => db.style.create({ data: {
        id,
        code: product.code,
        name: product.name,
        description: 'Made-up test data (the data pack).',
        productType,
        productTypeProfileId: facts.profile,
        season: 'FW27',
        brandPartyId: product.customer ? facts.partyOf(product.customer) : null,
        sizeScaleId: scale ? ctx.key(scale.key) : facts.oneScale,
        sizes,
        baseSize: base,
        ppeCategory: protective ? PpeCategory.CATEGORY_II : PpeCategory.NOT_PPE,
        protectionSaid: true,
        ppeStandard,
        ppeClass: product.kind === 'gloves' ? null : draft ? null : product.ceClass,
        mtmAllowed: madeToMeasure,
        lifecycle: draft ? StyleLifecycle.DEVELOPMENT : StyleLifecycle.IN_PRODUCTION,
        lifecycleChangedAt: at,
        lifecycleChangedById: by,
        status: draft ? StyleStatus.DRAFT : StyleStatus.ACTIVE,
        createdAt: at,
        updatedAt: at,
        createdById: by,
      }, select: { id: true } }),
  )
  const colourKey = `cw:${product.key}:${product.palette}`
  await ctx.put(db, 'Colourway', colourKey, (id) => db.colourway.create({ data: { id, styleId, code: product.colour.code, name: product.colour.name, status: MasterStatus.ACTIVE, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }))
  for (const size of sizes) {
    await ctx.put(db, 'Variant', `var:${product.key}:${size}`, (id) => db.variant.create({ data: { id, styleId, colourwayId: ctx.key(colourKey), size, sku: `${product.code}-${product.colour.code}-${size}`, status: MasterStatus.ACTIVE, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }))
  }
  if (product.leather || product.kind === 'jacket' || product.kind === 'suit') {
    await ctx.put(db, 'StyleOptionGroup', `sog:${product.key}:leather`, (id) => db.styleOptionGroup.create({ data: { id, styleId, groupId: facts.leatherGroup, seq: 90, status: MasterStatus.ACTIVE, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }))
  }
  // Round 3 (finish walk W3): P's Rain over-jacket offers no leather ("No material is chosen": a thing before release, prod.js:35). Its
  // offer (round 1's, on the pack list above) is archived — a move only from ACTIVE.
  if (product.key === 'jacket-rain') await db.styleOptionGroup.updateMany({ where: { id: ctx.key(`sog:${product.key}:leather`), status: MasterStatus.ACTIVE }, data: { status: MasterStatus.ARCHIVED, version: { increment: 1 }, updatedAt: ctx.now } })
  if (product.kind === 'hoodie' || product.kind === 'tee') {
    await ctx.put(db, 'StyleOptionGroup', `sog:${product.key}:fabric`, (id) => db.styleOptionGroup.create({ data: { id, styleId, groupId: facts.fabricGroup, seq: 90, status: MasterStatus.ACTIVE, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }))
  }

  // Revision 1: made as a DRAFT, its routing, its BOM and its approved spec written (a released revision is frozen: rule 4), then released.
  const revisionKey = `rev:${product.key}:1`
  const revisionId = ctx.key(revisionKey)
  await ctx.put(db, 'StyleRevision', revisionKey, (id) => db.styleRevision.create({ data: { id, styleId, revision: 1, status: StyleRevisionStatus.DRAFT, changeNote: 'First revision (made-up test data).', createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }))
  const revision = await db.styleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { status: true } })
  if (revision.status === StyleRevisionStatus.DRAFT) {
    for (const [index, [department, minutes]] of ROUTES[product.kind].entries()) {
      const op = facts.operations.get(`DEPT-${department}`)
      if (!op) throw new Error(`20-products: the Owner's operation DEPT-${department} is not there.`)
      await ctx.put(db, 'RoutingOperation', `routing:${product.key}:${index + 1}`, (id) => db.routingOperation.create({ data: { id, styleId, revisionId, seq: (index + 1) * 10, operationId: op.id, code: op.code, name: op.name, nameI18n: op.nameI18n ?? undefined, workCentreKind: op.workCentreKind, standardMinutes: minutes, departmentId: op.departmentId, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }),
      )
    }
    for (const [index, [what, qty, section]] of BOMS[product.kind].entries()) {
      if (what === 'leather' && !product.leather) continue // the draft rain jacket and Volta's draft suit: no material chosen yet (P's gaps)
      const itemKey = what === 'leather' ? (product.leather === 'KANGAROO' ? 'item:kangaroo' : 'item:cowhide') : what
      const item = ITEMS.find((entry) => entry.key === itemKey)!
      await ctx.put(db, 'BomLine', `bom:${product.key}:${index + 1}`, (id) => db.bomLine.create({ data: { id, styleId, revisionId, seq: (index + 1) * 10, itemId: ctx.key(itemKey), qty, uom: item.uom, wastagePct: WASTE[what] ?? '0.0000', section, isMain: what === 'leather', createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }),
      )
    }
    if (sizes.length > 0 && base) await writeSpec(ctx, db, product, { styleId, revisionId, sizes, base, at, by, facts })
    if (!draft) await db.styleRevision.updateMany({ where: { id: revisionId, status: StyleRevisionStatus.DRAFT }, data: { status: StyleRevisionStatus.RELEASED, releasedAt: facts.released, releasedById: facts.olivia, updatedAt: facts.released } })
  }
  // A move only from the state it leaves (rule 2): a second run finds it ARCHIVED and moves nothing.
  if (product.status === 'ARCHIVED') await db.style.updateMany({ where: { id: styleId, status: StyleStatus.ACTIVE }, data: { status: StyleStatus.ARCHIVED, lifecycle: StyleLifecycle.DISCONTINUED, lifecycleChangedAt: ctx.ago({ days: 30 }), lifecycleChangedById: facts.olivia, updatedAt: ctx.ago({ days: 30 }) } })

  // FRONT and BACK: the prototype's drawing of its palette (files/s4), a SKETCH on its colour version, the FRONT the main picture.
  for (const [seq, view] of [StyleImageView.FRONT, StyleImageView.BACK].entries()) {
    const fileKey = `file:${product.key}:${view}`
    const file = await ctx.putFile(db, { lane: LANE, key: fileKey, companyId: null, recordType: 'Style', recordId: styleId, kind: 'PHOTO', at, createdById: by })
    await ctx.put(db, 'StyleImage', `img:${product.key}:${view}`, (id) => db.styleImage.create({ data: { id, styleId, colourwayId: ctx.key(colourKey), fileId: file.id, kind: StyleImageKind.SKETCH, view, seq, isMain: view === StyleImageView.FRONT, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }),
    )
  }
}

/**
 * FR-14 (R3 #16): revision 1's measurement spec — DRAFT, a TYPED value for every size of the style and every point of its kind (SPECS),
 * then APPROVED by Olivia (the database: approved with its values, every value of a style size, every point at the base size). Every
 * row through `ctx.put`; the approval a move only from DRAFT (rule 2). Only while the revision is a DRAFT (the caller's block).
 */
async function writeSpec(
  ctx: ProtoContext,
  db: FactoryClient,
  product: Product,
  input: { readonly styleId: string; readonly revisionId: string; readonly sizes: readonly string[]; readonly base: string; readonly at: Date; readonly by: string; readonly facts: ProductFacts },
): Promise<void> {
  const { styleId, revisionId, sizes, base, at, by, facts } = input
  const specKey = `spec:${product.key}:1`
  const { id: specId } = await ctx.put(db, 'MeasurementSpec', specKey, (id) =>
    db.measurementSpec.create({ data: { id, styleId, revisionId, baseSize: base, status: MeasurementSpecStatus.DRAFT, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }),
  )
  const baseIndex = sizes.indexOf(base)
  for (const [seq, row] of SPECS[product.kind].entries()) {
    const pointId = facts.points.get(row.point)!
    for (const [index, size] of sizes.entries()) {
      const nominal = (row.base + row.step * (index - baseIndex)).toFixed(2)
      await ctx.put(db, 'MeasurementSpecValue', `${specKey}:${row.point}:${size}`, (id) =>
        db.measurementSpecValue.create({ data: { id, revisionId, specId, pointOfMeasureId: pointId, size, seq: seq + 1, nominal, toleranceMinus: row.tolerance, tolerancePlus: row.tolerance, source: MeasurementValueSource.TYPED, createdAt: at, updatedAt: at, createdById: by }, select: { id: true } }),
      )
    }
  }
  await db.measurementSpec.updateMany({ where: { id: specId, status: MeasurementSpecStatus.DRAFT }, data: { status: MeasurementSpecStatus.APPROVED, approvedAt: at, approvedById: facts.olivia, version: { increment: 1 }, updatedAt: at } })
}
