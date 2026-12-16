import { PARTNER_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { STEP_UP_CLOSED } from '../../../admin/shared/model'
import type { PartnerKind, PartnerPerson, PartnerRole, PortalAccess, ProductionLimits, ProductionLimitsView } from '../../../admin/users/partners/api'
import type { FreezeList, FreezeRule } from './limits/api' // F-PR-07
import type { LimitsModel, SupervisorModel } from './limits/model' // F-PR-07; F-SA-272: SupervisorModel
import { limitsDraftOf } from './limits/model' // F-SA-272
import type { PartnerCan } from '../../../admin/users/partners/model'
import type { PortalAccessModel, RequestRow } from './model'
import type { DesignerSlot } from './designer/api' // F-CP-155
import type { DesignerModel } from './designer/model' // F-CP-155
import type { CustomerWaitOrder } from './waits' // owr-s2-19 step 1 (O9)

/**
 * Made-up partner portals for the design review (B-W2b-180): never a real customer, supplier, person or address. The roles
 * are factory-domain's own partner templates (as the API offers them), so the cards and words match the real ones.
 */

export const PREFIX = '/w/DEMO'
export const DEMO_NOW = '2026-10-29T09:42:00.000Z'
export const DEMO_TODAY = '2026-10-29'
const at = (day: number, hour: number, minute = 0, month = 9) => new Date(Date.UTC(2026, month, day, hour, minute)).toISOString()
const uid = (n: number) => `0190f0e2-a180-7000-8000-${String(n).padStart(12, '0')}`

export const ALL_RIGHTS: PartnerCan = { view: true, invite: true, manage: true, preview: true, requests: true }
export const READ_ONLY: PartnerCan = { view: true, invite: false, manage: false, preview: false, requests: false }

export function rolesOf(kinds: readonly PartnerKind[], allowed: readonly string[] = []): PartnerRole[] {
  return PARTNER_ROLE_TEMPLATES.filter((template) => template.kind !== null && kinds.includes(template.kind)).map((template) => ({
    key: template.key,
    kind: template.kind!,
    name: template.name,
    description: template.description,
    seesPrices: template.grains.includes('price'),
    admin: template.admin,
    capabilities: { allowed: [...template.capabilities.allowed], byDefault: [...template.capabilities.byDefault] },
    offered: allowed.length === 0 || allowed.includes(template.key),
  }))
}

const person = (n: number, over: Partial<PartnerPerson> & Pick<PartnerPerson, 'displayName' | 'email'>): PartnerPerson => ({
  id: uid(n),
  kind: 'CUSTOMER',
  status: 'ACTIVE',
  roleKey: 'customer-buyer',
  roleName: 'Buyer',
  seesPrices: true,
  admin: false,
  capabilities: ['comment', 'upload', 'approve'],
  accessUntil: null,
  accessEndsSoon: false,
  lastSignInAt: at(28, 15, 10),
  invitation: null,
  version: 3,
  ...over,
})

export const CUSTOMER_PEOPLE: PartnerPerson[] = [
  person(1, { displayName: 'Giulia Esempio', email: 'giulia.esempio@example.com', roleKey: 'customer-admin', roleName: 'Admin', admin: true, lastSignInAt: at(29, 8, 55) }),
  person(2, { displayName: 'Marco Prova', email: 'marco.prova@example.com' }),
  person(3, { displayName: 'Sara Demo', email: 'sara.demo@example.com', roleKey: 'customer-finance', roleName: 'Finance', capabilities: ['comment', 'upload'], accessUntil: at(3, 22, 59, 10), accessEndsSoon: true }),
  person(4, { displayName: 'Paolo Campione', email: 'paolo.campione@example.com', status: 'INVITED', roleKey: null, roleName: null, seesPrices: false, capabilities: [], lastSignInAt: null, invitation: { id: uid(40), expiresAt: at(4, 9, 0, 10) }, version: 1 }),
  person(5, { displayName: 'Elena Modello', email: 'elena.modello@example.com', status: 'SUSPENDED', roleKey: 'customer-quality', roleName: 'Quality', seesPrices: false, capabilities: ['comment'], lastSignInAt: at(12, 11, 0) }),
  person(6, { displayName: 'Luca Passato', email: 'luca.passato@example.com', status: 'DEACTIVATED', roleKey: 'customer-viewer', roleName: 'Viewer', seesPrices: false, capabilities: [], lastSignInAt: at(2, 9, 0) }),
  // Asked for by the customer's own admin at an address another organisation holds: the office reads why nothing happens.
  person(20, { displayName: 'Rita Saggio', email: 'rita.saggio@example.com', status: 'INVITED', roleKey: 'customer-viewer', roleName: 'Viewer', seesPrices: false, capabilities: [], lastSignInAt: null, invitation: { id: uid(60), expiresAt: at(5, 9, 0, 10) }, heldBy: 'OTHER_ORGANISATION', version: 1 }),
]

export const SUPPLIER_PEOPLE: PartnerPerson[] = [
  person(11, { displayName: 'Anna Conceria', email: 'anna@conceria-demo.example', kind: 'SUPPLIER', roleKey: 'supplier-admin', roleName: 'Admin', admin: true, seesPrices: false, lastSignInAt: at(29, 7, 40) }),
  person(12, { displayName: 'Bruno Spedizioni', email: 'bruno@conceria-demo.example', kind: 'SUPPLIER', roleKey: 'supplier-orders', roleName: 'Orders', seesPrices: false }),
  person(13, { displayName: 'Carla Fatture', email: 'carla@conceria-demo.example', kind: 'SUPPLIER', status: 'INVITED', roleKey: null, roleName: null, seesPrices: false, capabilities: [], lastSignInAt: null, invitation: { id: uid(41), expiresAt: at(2, 9, 0, 10) }, version: 1 }),
]

export function customerAccess(over: Partial<PortalAccess> = {}): PortalAccess {
  return {
    party: { id: '0190f0e2-1000-7000-8000-000000000001', code: 'MODA-DEMO', name: 'Moda Demo', roles: ['CUSTOMER'], status: 'ACTIVE', companyId: '0190f0e2-0001-7000-8000-000000000001' },
    kinds: ['CUSTOMER'],
    settings: { portalOn: true, maxUsers: 10, allowedRoleKeys: [], version: 4 },
    seats: { taken: 5, max: 10 },
    roles: rolesOf(['CUSTOMER']),
    people: CUSTOMER_PEOPLE,
    termsInForce: true,
    ...over,
  }
}

export function supplierAccess(over: Partial<PortalAccess> = {}): PortalAccess {
  return {
    party: { id: '0190f0e2-1000-7000-8000-000000000011', code: 'CONCERIA-DEMO', name: 'Conceria Demo', roles: ['SUPPLIER'], status: 'ACTIVE', companyId: '0190f0e2-0001-7000-8000-000000000001' },
    kinds: ['SUPPLIER'],
    settings: { portalOn: true, maxUsers: null, allowedRoleKeys: [], version: 2 },
    seats: { taken: 3, max: null },
    roles: rolesOf(['SUPPLIER']),
    people: SUPPLIER_PEOPLE,
    termsInForce: true,
    ...over,
  }
}

// ---- L5 (cp-fx14; customer page walk; #1767 follow-up 15): an adviser's portal — a party with the CONSULTANT role whose people are
// guests: the Accountant, a role that sees prices, which only the Owner gives from the office. Made-up: Studio Esempio, Anna Conti.
export const ADVISER_PARTY_ID = '0190f0e2-1000-7000-8000-000000000021'

export const ADVISER_PEOPLE: PartnerPerson[] = [
  person(21, { displayName: 'Anna Conti', email: 'anna.conti@studio-esempio.example', kind: 'GUEST', roleKey: 'guest-accountant', roleName: 'Accountant', seesPrices: true, capabilities: ['comment'], accessUntil: at(30, 22, 59, 10), lastSignInAt: at(27, 16, 20) }),
]

/** The roles as the API's read says them: `ownerGives` for a guest's role that sees prices (the API's people.ts ownerGivesRole). */
export const withOwnerGives = (roles: readonly PartnerRole[]): PartnerRole[] => roles.map((role) => ({ ...role, ownerGives: role.kind === 'GUEST' && role.seesPrices }))

/** An adviser's Portal access as GET /partners/:partyId answers it; `mayGivePriceRole` false: read by Sales (anyone but the Owner). */
export function adviserAccess(over: Partial<PortalAccess> = {}): PortalAccess {
  return {
    party: { id: ADVISER_PARTY_ID, code: 'STUDIO-ESEMPIO', name: 'Studio Esempio', roles: ['CONSULTANT'], status: 'ACTIVE', companyId: '0190f0e2-0001-7000-8000-000000000001' },
    kinds: ['GUEST'],
    settings: { portalOn: true, maxUsers: null, allowedRoleKeys: [], version: 2 },
    seats: { taken: 1, max: null },
    roles: withOwnerGives(rolesOf(['GUEST'])),
    people: ADVISER_PEOPLE,
    termsInForce: true,
    mayGivePriceRole: false,
    ...over,
  }
}
// ---- end L5

export const REQUESTS: RequestRow[] = [
  {
    id: uid(60),
    kind: 'UPLOAD_DOCUMENT',
    verb: { it: 'Carica', en: 'Upload' },
    words: { it: 'Carica il documento richiesto per Moda Demo', en: 'Upload the document we asked for on Moda Demo' },
    record: { type: 'Party', id: '0190f0e2-1000-7000-8000-000000000001', label: 'Moda Demo' },
    companyId: '0190f0e2-0001-7000-8000-000000000001',
    dueAt: at(27, 22, 59),
    due: 'OVERDUE',
    askedBy: 'Chiara Ufficio',
    status: 'OPEN',
    closedAt: null,
    version: 1,
    createdAt: at(20, 10, 0),
    href: `${PREFIX}/sales/customers/0190f0e2-1000-7000-8000-000000000001`,
  },
  {
    id: uid(61),
    kind: 'ANSWER_MESSAGE',
    verb: { it: 'Rispondi', en: 'Answer' },
    words: { it: 'Rispondi al nostro messaggio su SO-2026-0042', en: 'Answer our message on SO-2026-0042' },
    record: { type: 'SalesOrder', id: uid(62), label: 'SO-2026-0042' },
    companyId: '0190f0e2-0001-7000-8000-000000000001',
    dueAt: at(5, 22, 59, 10),
    due: 'LATER',
    askedBy: null,
    status: 'OPEN',
    closedAt: null,
    version: 2,
    createdAt: at(28, 16, 0),
    href: `${PREFIX}/sales/orders/${uid(62)}`,
  },
]

/**
 * owr-s2-19 step 1 (O9): what waits on Moda Demo per open order, as owr-s2-9c's GET /sales/customers/:partyId/customer-waits answers
 * (the server's own words for each kind; made-up order numbers of the office's series).
 */
export const WAITS: CustomerWaitOrder[] = [
  {
    orderId: uid(62),
    number: 'SO-2026-0042',
    things: [
      { kind: 'DESIGN', words: { en: "The design waits for the customer's approval", it: "Il disegno attende l'approvazione del cliente" } },
      { kind: 'DEPOSIT', words: { en: 'The deposit is open', it: "L'acconto è aperto" } },
    ],
  },
  { orderId: uid(63), number: 'SO-2026-0047', things: [{ kind: 'ACCEPT', words: { en: 'The changed order waits for the customer to accept it', it: "L'ordine modificato attende l'accettazione del cliente" } }] },
]

export function portalModel(side: 'customers' | 'suppliers', over: Partial<PortalAccessModel> = {}): PortalAccessModel {
  const access = side === 'customers' ? customerAccess() : supplierAccess()
  return {
    side,
    prefix: PREFIX,
    partyName: access.party.name,
    access,
    problem: null,
    can: ALL_RIGHTS,
    today: DEMO_TODAY,
    now: DEMO_NOW,
    asOf: DEMO_NOW,
    live: 'live',
    signedIn: null,
    showLeft: false,
    selected: [],
    dialog: null,
    busy: false,
    dialogProblem: null,
    notice: null,
    stepUp: STEP_UP_CLOSED,
    requests: { items: side === 'customers' ? REQUESTS : [], problem: null, selected: [] },
    previewing: false,
    // F-PR-07: a customer's Portal access draws the production limits card.
    limits: side === 'customers' ? limitsModel() : null,
    // owr-s2-19 step 1 (O9): the customer's Portal settings reads what waits on it (no picture read in the design index: placeholders).
    ...(side === 'customers' ? { waits: { orders: WAITS, problem: null, pictures: null } } : {}),
    ...over,
  }
}

// ── F-PR-07: the production limits card (made-up: Moda Demo, office people Bea Esempio and Carlo Prova) ─────────────────────

export const OFFICE_PEOPLE = Object.freeze({
  bea: { id: uid(80), name: 'Bea Esempio', me: false },
  carlo: { id: uid(81), name: 'Carlo Prova', me: false },
  me: { id: uid(82), name: 'Alex Demo', me: true },
})

/** The card as GET /partners/:id/production answers for Moda Demo: everything at its default (Status only, all off). */
export function productionLimits(over: Partial<ProductionLimitsView> = {}, mayManage = true): ProductionLimits {
  const party = customerAccess().party
  return {
    party,
    production: {
      level: 'STATUS',
      urgency: { on: false, max: 3, now: 0, dormant: null, overQuota: null },
      askKinds: [],
      openAsks: [],
      approver: null,
      overrideFourEyes: false,
      supervisor: null,
      backup: null,
      productionRoleOffered: true,
      productionRoleWords: null,
      version: 4,
      ...over,
    },
    mayManage,
  }
}

const rule = (n: number, over: Partial<FreezeRule> & Pick<FreezeRule, 'field' | 'frozenFrom' | 'action'>): FreezeRule => ({
  id: uid(n),
  companyId: '0190f0e2-0001-7000-8000-000000000001',
  partyId: null,
  fieldWords: { en: 'field', it: 'campo' },
  stageWords: { en: 'stage', it: 'fase' },
  active: true,
  note: null,
  words: { en: 'frozen', it: 'bloccato' },
  updatedBy: 'Chiara Ufficio',
  updatedAt: at(20, 9, 0),
  version: 1,
  ...over,
})

/** The company's freeze points (sizes at Cutting, dates at Sewing) beside Moda Demo's own (colourway at Released). */
export function freezeList(over: Partial<FreezeList> = {}): FreezeList {
  const partyId = customerAccess().party.id
  const words: Record<FreezeList['fields'][number]['field'], { en: string; it: string }> = {
    SIZE_QUANTITY: { en: 'sizes and quantities', it: 'taglie e quantità' },
    COLOURWAY: { en: 'colourway', it: 'variante colore' },
    OPTION: { en: 'options', it: 'opzioni' },
    DELIVERY_DATE: { en: 'delivery date', it: 'data di consegna' },
    SHIP_TO: { en: 'delivery address', it: 'indirizzo di consegna' },
    PRICE: { en: 'prices', it: 'prezzi' },
  }
  const scope = { SIZE_QUANTITY: 'SIZE', COLOURWAY: 'LINE', OPTION: 'LINE', PRICE: 'LINE', DELIVERY_DATE: 'ORDER', SHIP_TO: 'ORDER' } as const
  return {
    companyId: '0190f0e2-0001-7000-8000-000000000001',
    partyId,
    rules: [
      rule(90, { field: 'SIZE_QUANTITY', frozenFrom: 'CUT', action: 'CHANGE_REQUEST' }),
      rule(91, { field: 'SIZE_QUANTITY', frozenFrom: 'SEWING', action: 'BLOCKED' }),
      rule(92, { field: 'DELIVERY_DATE', frozenFrom: 'SEWING', action: 'CHANGE_REQUEST' }),
      rule(93, { field: 'COLOURWAY', frozenFrom: 'RELEASED', action: 'BLOCKED', partyId }),
    ],
    fields: (Object.keys(words) as Array<keyof typeof words>).map((field) => ({ field, words: words[field], scope: scope[field], set: field === 'COLOURWAY' ? ('CUSTOMER' as const) : ('COMPANY' as const) })),
    mayManage: true,
    ...over,
  }
}

/** F-SA-272: the customer Overview's "Who looks after <customer>" card (the supervisor and backup, moved from the limits card). */
export function supervisorModel(over: Partial<SupervisorModel> = {}): SupervisorModel {
  return {
    state: 'ready',
    read: productionLimits(),
    problem: null,
    supervise: true,
    pick: { status: 'ready', people: [OFFICE_PEOPLE.me, OFFICE_PEOPLE.bea, OFFICE_PEOPLE.carlo], complete: true, ordersOnDefault: 7 },
    busy: false,
    saveProblem: null,
    ...over,
  }
}

export function limitsModel(over: Partial<LimitsModel> = {}): LimitsModel {
  return {
    state: 'ready',
    read: productionLimits(),
    problem: null,
    freeze: { status: 'ready', list: freezeList() },
    freezeDialog: null,
    companyName: 'Demo Factory',
    busy: false,
    saveProblem: null,
    ...over,
  }
}
// ── end F-PR-07 ──

/** F-SA-272: the states of the customer Overview's supervisor card (the record's design cases draw them). */
export const SUPERVISOR_CASES: Readonly<Record<'saved' | 'first' | 'held' | 'everyCompany' | 'nobody' | 'refused', SupervisorModel>> = {
  saved: supervisorModel({ read: productionLimits({ supervisor: { id: OFFICE_PEOPLE.bea.id, name: OFFICE_PEOPLE.bea.name, active: true }, backup: { id: OFFICE_PEOPLE.carlo.id, name: OFFICE_PEOPLE.carlo.name, active: true }, version: 6 }) }),
  first: supervisorModel({ draft: { ...limitsDraftOf(productionLimits().production), supervisorId: OFFICE_PEOPLE.bea.id, backupId: OFFICE_PEOPLE.carlo.id } }),
  held: supervisorModel({ supervise: false, pick: { status: 'held', key: 'held.noRight', ns: 'production-supervisor' } }),
  everyCompany: supervisorModel({ pick: { status: 'held', key: 'limits.supervisor.heldEveryCompany', ns: 'portal-access' } }),
  nobody: supervisorModel({ pick: { status: 'ready', people: [], complete: true, ordersOnDefault: 0 } }),
  refused: supervisorModel({ saveProblem: { key: 'skip.NO_MEASUREMENTS', ns: 'production-supervisor' } }),
}

// ── F-CP-155: the factory designer rows on "Who looks after <customer>" (made-up office people; the customer's portal people never) ──
export const DESIGNERS = Object.freeze({
  giulia: { id: uid(83), name: 'Giulia Verdi', me: false },
  elena: { id: uid(84), name: 'Elena Rossi', me: false },
})

export function designerSlot(over: Partial<DesignerSlot> = {}): DesignerSlot {
  return {
    partyId: customerAccess().party.id,
    designer: { id: DESIGNERS.giulia.id, name: DESIGNERS.giulia.name, state: 'OK' },
    backup: { id: DESIGNERS.elena.id, name: DESIGNERS.elena.name, state: 'OK' },
    since: at(12, 9, 0, 10),
    portalOn: true,
    version: 5,
    mayManage: true,
    ...over,
  }
}

const CHOICES = { people: [OFFICE_PEOPLE.me, DESIGNERS.giulia, DESIGNERS.elena, OFFICE_PEOPLE.bea], complete: true }

export function designerModel(over: Partial<DesignerModel> = {}, slot: DesignerSlot = designerSlot()): DesignerModel {
  return { read: { status: 'ready', slot }, manage: true, dialog: null, notice: null, ...over }
}

/** The states of the designer rows (the customer record's design cases draw them under the supervisor). */
export const DESIGNER_CASES: Readonly<Record<'set' | 'empty' | 'lost' | 'portalOff' | 'held' | 'everyCompany' | 'change' | 'refused' | 'loading' | 'error', DesignerModel>> = {
  set: designerModel(),
  empty: designerModel({}, designerSlot({ designer: null, backup: null, since: null, version: 0 })),
  lost: designerModel({}, designerSlot({ designer: { id: DESIGNERS.giulia.id, name: DESIGNERS.giulia.name, state: 'NO_REACH' } })),
  portalOff: designerModel({}, designerSlot({ portalOn: false })),
  held: designerModel({ manage: false }),
  everyCompany: designerModel({}, designerSlot({ mayManage: false })),
  change: designerModel({ dialog: { draft: { designerId: DESIGNERS.giulia.id, backupId: DESIGNERS.elena.id }, choices: { status: 'ready', choices: CHOICES }, busy: false, fields: {}, problem: null } }),
  refused: designerModel({ dialog: { draft: { designerId: OFFICE_PEOPLE.bea.id, backupId: null }, choices: { status: 'ready', choices: CHOICES }, busy: false, fields: { designerId: { key: 'customers.designer.refusal.NO_REACH' } }, problem: null } }),
  loading: designerModel({ read: { status: 'loading' } }),
  error: designerModel({ read: { status: 'error', key: 'problem.unavailable' } }),
}
// ── end F-CP-155 ──
