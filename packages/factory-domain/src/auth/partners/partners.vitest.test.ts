import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../permissions/catalogue'
import { roleProblems } from '../roles/roles'
import { PARTNER_ROLE_TEMPLATES, partnerTemplateOf, ROLE_TEMPLATES, SYSTEM_ROLE_TEMPLATES, systemTemplateOf, templateOf } from '../roles/templates'
import { partnerRoleTemplates, partnerTemplateProblems } from '../roles/partner-templates'
import { kindFits, partnerKindsOf } from './kinds'
import { composePartnerMail } from './mail'
import { accessEndsSoon, allowedRoleKeysProblems, choiceProblems, holdsSeat, offeredTemplates, previewPermissions, roleKeysOf, seatProblem, splitRoleKeys } from './rules'
import { DESIGNER_REFUSALS, DESIGNER_WORDS, designerState, designerWords, personRefusals, portalDesignerName, slotRefusals } from './designer' // B-CP-078

const NOW = new Date('2026-11-07T09:00:00.000Z')
const DAY = 24 * 60 * 60_000
const keysOf = (kind: string | null) => PARTNER_ROLE_TEMPLATES.filter((template) => template.kind === kind).map((template) => template.key)

describe('the partner role templates (SAL-060, SCM-092, PLT-021)', () => {
  it('are the roles of the design per kind, plus the three capabilities, and valid', () => {
    expect(partnerTemplateProblems(PARTNER_ROLE_TEMPLATES)).toEqual([])
    // B-PR-13: + the customer Production role.
    expect(keysOf('CUSTOMER')).toEqual(['customer-buyer', 'customer-finance', 'customer-quality', 'customer-designer', 'customer-production', 'customer-viewer', 'customer-admin'])
    expect(keysOf('SUPPLIER')).toEqual(['supplier-orders', 'supplier-invoices', 'supplier-quality', 'supplier-admin'])
    expect(keysOf('SUBCONTRACTOR')).toEqual(['subcontractor-jobs', 'subcontractor-admin'])
    expect(keysOf('GUEST')).toEqual(['guest-accountant'])
    expect(keysOf(null)).toEqual(['partner-comment', 'partner-upload', 'partner-approve'])
  })

  it('see prices only as a customer Buyer, Finance or Admin (and the adviser); never cost, margin or pay; a supplier never (C2)', () => {
    const pricing = PARTNER_ROLE_TEMPLATES.filter((template) => template.grains.length > 0).map((template) => template.key)
    expect(pricing).toEqual(['customer-buyer', 'customer-finance', 'customer-admin', 'guest-accountant'])
    expect(PARTNER_ROLE_TEMPLATES.every((template) => template.grains.every((grain) => grain === 'price'))).toBe(true)
    expect(PARTNER_ROLE_TEMPLATES.every((template) => !template.requireMfa)).toBe(true)
  })

  it('hold only partner permissions and the reads shared with the party; an admin holds its kind and manages colleagues', () => {
    for (const template of PARTNER_ROLE_TEMPLATES) {
      for (const permission of template.permissions) expect(FACTORY_PERMISSIONS.get(permission)?.partner === true || permission === 'files.read' || permission === 'threads.read').toBe(true)
    }
    expect(partnerTemplateOf('customer-admin')?.permissions).toContain('portal.colleagues.manage')
    expect(partnerTemplateOf('customer-buyer')?.permissions).not.toContain('portal.colleagues.manage')
    // B-W2b-201: + portal.accounting.view (the accountant's room).
    expect(partnerTemplateOf('guest-accountant')?.permissions).toEqual(['files.read', 'portal.accounting.view', 'portal.home.view', 'portal.search', 'threads.read'])
    expect(partnerTemplateOf('partner-approve')?.permissions).toEqual(['portal.approve'])
  })

  it('take a later step\'s permissions, and the kind\'s admin follows them by itself', () => {
    const later = partnerRoleTemplates([{ 'supplier-orders': ['portal.comment'] }])
    expect(later.find((template) => template.key === 'supplier-orders')?.permissions).toContain('portal.comment')
    expect(later.find((template) => template.key === 'supplier-admin')?.permissions).toContain('portal.comment')
    expect(later.find((template) => template.key === 'supplier-quality')?.permissions).not.toContain('portal.comment')
  })

  it('find a partner role that holds an office permission, a cost, two-factor or a price on a supplier portal', () => {
    const base = partnerTemplateOf('supplier-orders')!
    expect(partnerTemplateProblems([{ ...base, permissions: ['quotes.view'] }])).toEqual(['supplier-orders: a partner role holds only partner permissions, not quotes.view'])
    expect(partnerTemplateProblems([{ ...base, grains: ['cost'] }])).toContain('supplier-orders: a partner role sees at most the price, not cost')
    expect(partnerTemplateProblems([{ ...base, grains: ['price'] }])).toEqual(["supplier-orders: no price on a supplier's or workshop's portal (Owner answer C2)"])
    expect(partnerTemplateProblems([{ ...base, requireMfa: true }])).toEqual(['supplier-orders: a partner role cannot require two-factor (a portal session steps up by e-mail code)'])
  })

  it('are system roles beside the office and floor ones; no office or floor template holds a portal permission', () => {
    expect(SYSTEM_ROLE_TEMPLATES).toHaveLength(ROLE_TEMPLATES.length + PARTNER_ROLE_TEMPLATES.length)
    expect(systemTemplateOf('customer-buyer')?.audience).toBe('partner')
    expect(templateOf('customer-buyer')).toBeUndefined()
    expect(FACTORY_PERMISSIONS.assignable.some((definition) => definition.partner === true)).toBe(false)
    // B-W2b-201: + portal.accounting.view; B-W2b-262: + portal.samples.view; B-PR-13: + portal.production.view, .urgency;
    // B-TH-066: + portal.projects.view (a read, held only by the partner templates — the line below holds it off the office's);
    // owb-b2 (order workflow plan D, PL-schema: "I paid"): + portal.payments.notify (last; the customer Buyer's, the Admin follows).
    // owr- (plan.md § 3 D2 a, D10, D11 lines 5 + 6; R25): + the chat groups and an order's people (the Buyer's), then the brand's own
    // customer book (the Buyer's, Finance's and the Designer's), last; each customer Admin follows.
    expect(FACTORY_PERMISSIONS.partnerAssignable.map((definition) => definition.name)).toEqual(['portal.colleagues.view', 'portal.colleagues.manage', 'portal.comment', 'portal.upload', 'portal.approve', 'portal.home.view', 'portal.salesOrders.view', 'portal.purchaseOrders.view', 'portal.customerDocuments.view', 'portal.customerDocuments.conformity', 'portal.customerDocuments.finance', 'portal.catalogue.view', 'portal.orderRequests.manage', /* B-CP-070 */ 'portal.orderDrafts.edit', 'portal.addresses.view', 'portal.addresses.manage', 'portal.salesOrders.ask', 'portal.search', 'portal.payments.view', 'portal.payments.pay', 'portal.jobs.view', 'portal.shipNotices.view', 'portal.supplierDocuments.view', 'portal.supplierProfile.view', 'portal.supplierProfile.change', 'portal.returns.view', 'portal.returns.request', 'portal.complaints.view', 'portal.approvals.view', 'portal.accounting.view', 'portal.samples.view', 'portal.supplierBank.view', 'portal.supplierBank.propose', 'portal.production.view', 'portal.production.urgency', /* B-TH-066 */ 'portal.projects.view', /* owb-b2 */ 'portal.payments.notify', /* owr- */ 'portal.chatGroups.manage', /* owr-s1-c5 */ 'portal.chatGroups.start', 'portal.orderPeople.manage', 'portal.brandCustomers.view', 'portal.brandCustomers.manage', /* N22 */ 'portal.designerShares.manage', 'portal.privateDetails.view', /* box labels */ 'portal.boxes.receive'])
    // B-TH-066: the projects read is a read, on partner templates only.
    expect(FACTORY_PERMISSIONS.get('portal.projects.view')?.risk).toBe('read')
    expect(PARTNER_ROLE_TEMPLATES.filter((template) => template.permissions.includes('portal.projects.view')).length).toBeGreaterThan(0)
    expect(ROLE_TEMPLATES.some((template) => template.permissions.some((name) => name.startsWith('portal.')))).toBe(false)
    for (const key of ['admin', 'sales', 'buyer', 'owner']) expect(templateOf(key)?.permissions).toEqual(expect.arrayContaining(['partners.view', 'partners.invite', 'partners.manage', 'partners.preview']))
    expect(templateOf('read_only')?.permissions).toContain('partners.view')
    expect(templateOf('read_only')?.permissions).not.toContain('partners.preview')
    expect(roleProblems({ name: 'Copy', requireMfa: false, permissions: ['portal.comment'], grains: [] })).toMatchObject([{ path: 'permissions/0', message: 'Held only by partner roles (a portal\'s people).' }])
  })
})

describe('kinds, choices and limits (PLT-006, PLT-021, PLT-022)', () => {
  it('fit a kind to the party\'s roles', () => {
    expect(partnerKindsOf(['BRAND', 'SUPPLIER'])).toEqual(['CUSTOMER', 'SUPPLIER'])
    expect(partnerKindsOf(['CARRIER'])).toEqual([])
    expect(kindFits('GUEST', ['CONSULTANT'])).toBe(true)
    expect(kindFits('SUBCONTRACTOR', ['SUPPLIER'])).toBe(false)
  })

  it('keep a choice within the kind, the allowed roles and the capabilities; an adviser always has an end', () => {
    const limits = { maxUsers: null, allowedRoleKeys: [] }
    expect(choiceProblems({ kind: 'CUSTOMER', roleKey: 'customer-buyer', capabilities: ['comment', 'approve'], accessUntil: null }, limits, NOW)).toEqual([])
    expect(choiceProblems({ kind: 'CUSTOMER', roleKey: 'supplier-orders', capabilities: [], accessUntil: null }, limits, NOW)[0]).toMatchObject({ path: 'roleKey' })
    expect(choiceProblems({ kind: 'CUSTOMER', roleKey: 'customer-buyer', capabilities: [], accessUntil: null }, { maxUsers: null, allowedRoleKeys: ['customer-viewer'] }, NOW)).toMatchObject([{ path: 'roleKey', message: "This organisation's portal offers only: Viewer." }])
    expect(choiceProblems({ kind: 'CUSTOMER', roleKey: 'customer-viewer', capabilities: ['approve'], accessUntil: null }, limits, NOW)).toMatchObject([{ path: 'capabilities/0', message: 'A Viewer cannot approve or sign.' }])
    expect(choiceProblems({ kind: 'GUEST', roleKey: 'guest-accountant', capabilities: [], accessUntil: null }, limits, NOW)).toMatchObject([{ path: 'accessUntil', message: "An adviser's access always ends: give the date." }])
    expect(choiceProblems({ kind: 'GUEST', roleKey: 'guest-accountant', capabilities: [], accessUntil: new Date(NOW.getTime() - 1) }, limits, NOW)).toMatchObject([{ path: 'accessUntil', message: 'The end of access must be in the future.' }])
    expect(allowedRoleKeysProblems(['customer-buyer', 'partner-comment', 'customer-buyer']).map((issue) => issue.path)).toEqual(['allowedRoleKeys', 'allowedRoleKeys/1'])
    expect(offeredTemplates('SUPPLIER', ['supplier-orders', 'customer-buyer']).map((template) => template.key)).toEqual(['supplier-orders'])
  })

  it('store a choice as role keys and read it back', () => {
    const keys = roleKeysOf('customer-buyer', ['approve', 'comment'])
    expect(keys).toEqual(['customer-buyer', 'partner-comment', 'partner-approve'])
    expect(splitRoleKeys(keys)).toEqual({ roleKey: 'customer-buyer', capabilities: ['comment', 'approve'], unknown: [] })
    expect(splitRoleKeys(['partner-upload', 'custom.x'])).toEqual({ roleKey: null, capabilities: ['upload'], unknown: ['custom.x'] })
  })

  it('count seats over active, suspended and openly invited people, and say when none is left', () => {
    expect([holdsSeat({ status: 'ACTIVE', invitationOpen: false }), holdsSeat({ status: 'INVITED', invitationOpen: false }), holdsSeat({ status: 'INVITED', invitationOpen: true }), holdsSeat({ status: 'DEACTIVATED', invitationOpen: false })]).toEqual([true, false, true, false])
    expect(seatProblem({ maxUsers: null }, 50, 'Brand Alpha')).toBeNull()
    expect(seatProblem({ maxUsers: 3 }, 2, 'Brand Alpha')).toBeNull()
    expect(seatProblem({ maxUsers: 3 }, 3, 'Brand Alpha')).toBe('The portal of Brand Alpha holds at most 3 people, and 3 are invited or active. Deactivate someone first, or ask for more.')
  })

  it('say "access ends soon" within 7 days, not after it ended', () => {
    expect(accessEndsSoon(null, NOW)).toBe(false)
    expect(accessEndsSoon(new Date(NOW.getTime() + 7 * DAY), NOW)).toBe(true)
    expect(accessEndsSoon(new Date(NOW.getTime() + 8 * DAY), NOW)).toBe(false)
    expect(accessEndsSoon(new Date(NOW.getTime() - 1), NOW)).toBe(false)
  })

  it('let an office preview read what the party\'s people could read, never a write', () => {
    // B-W2b-185: the customer's open items too (a preview holds no grain: no amount); B-W2b-262: the samples page (it opens nothing);
    // B-PR-13: its production read (never the urgency mark: a write). B-TH-066: its projects read (a read; a portal person still
    // sees only the projects it was added to, the API's check).
    expect(previewPermissions(['CUSTOMER'])).toEqual(['files.read', 'portal.addresses.view', 'portal.approvals.view', 'portal.catalogue.view', 'portal.colleagues.view', 'portal.complaints.view', 'portal.customerDocuments.conformity', 'portal.customerDocuments.finance', 'portal.customerDocuments.view', 'portal.home.view', 'portal.payments.view', /* N22 */ 'portal.privateDetails.view', 'portal.production.view', /* B-TH-066 */ 'portal.projects.view', 'portal.returns.view', 'portal.salesOrders.view', 'portal.samples.view', 'portal.search', 'threads.read'])
    // B-W2b-201: an office preview of the accountant's firm reads the room (it never downloads: the API refuses a preview's).
    expect(previewPermissions(['GUEST'])).toEqual(['files.read', 'portal.accounting.view', 'portal.home.view', 'portal.search', 'threads.read'])
    expect(previewPermissions([])).toEqual([])
  })

  // owr- (base settle 5, plan.md § 3 D10): the brand's own customer book is invisible to the factory, a preview included.
  it('never lets an office preview read the brand\'s own customer book, though the customer\'s Buyer, Finance and Designer read it', () => {
    expect(FACTORY_PERMISSIONS.get('portal.brandCustomers.view')?.risk).toBe('read')
    expect(partnerTemplateOf('customer-buyer')?.permissions).toContain('portal.brandCustomers.view')
    for (const kinds of [['CUSTOMER'], ['CUSTOMER', 'SUPPLIER'], ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR', 'GUEST']] as const) {
      expect(previewPermissions(kinds), kinds.join('+')).not.toContain('portal.brandCustomers.view')
      expect(previewPermissions(kinds).filter((name) => name.startsWith('portal.brandCustomers.')), kinds.join('+')).toEqual([])
    }
  })
})

describe('the partner mails', () => {
  const context = { locale: 'en' as const, company: { legalName: 'Example S.r.l.', tradeName: 'Example', address: null, vatNumber: null, fiscalCode: null, reaOffice: null, reaNumber: null, shareCapital: null, soleShareholder: null, inLiquidation: null, currency: 'EUR', pec: null, documentFooter: null } as never, privacyUrl: 'https://factory.example/privacy/x' }

  it('invite with the sign-in page, the role and both ends, no secret', () => {
    const mail = composePartnerMail(
      { template: 'auth.portal_invitation', recipientName: 'Anna', portalName: 'Example', organisation: 'Brand Alpha', invitedBy: 'Marco (Example)', roleName: 'Buyer', opens: 'SIGN_IN', link: 'https://factory.example/p/signin?tenant=t&company=C1', expiresAt: new Date(NOW.getTime() + 7 * DAY), accessUntil: new Date(NOW.getTime() + 30 * DAY) },
      context,
    )
    expect(mail.subject).toBe('Invitation to the Example portal')
    expect(mail.text).toContain('Marco (Example) invited you to the Example portal for Brand Alpha, as Buyer.')
    expect(mail.text).toContain('https://factory.example/p/signin?tenant=t&company=C1')
    expect(mail.text).toContain('Your access lasts until')
    expect(() => composePartnerMail({ template: 'auth.portal_invitation', recipientName: 'A', portalName: 'E', organisation: 'B', invitedBy: 'M', roleName: 'Buyer', opens: 'SIGN_IN', link: 'javascript:alert(1)', expiresAt: NOW, accessUntil: null }, context)).toThrow(/http/)
  })

  it('tell an ending access in Italian', () => {
    const mail = composePartnerMail({ template: 'auth.portal_access_ending', recipientName: 'Anna', portalName: 'Esempio', accessUntil: new Date(NOW.getTime() + 3 * DAY), contact: 'Esempio (info@esempio.example)' }, { ...context, locale: 'it' as const })
    expect(mail.subject).toBe('Il vostro accesso al portale sta per finire')
    expect(mail.text).toContain('Se vi serve ancora, scrivete a Esempio (info@esempio.example).')
  })
})

// ---- B-CP-078 (customer page plan C7, D12; review C4, F7): the factory designer slot -----------------------------------------------
describe('B-CP-078: the factory designer of a customer', () => {
  const office = { audience: 'OFFICE', status: 'ACTIVE', reaches: true }

  it('names only an active office person who reads and writes the customer’s threads; "not office" alone says it all', () => {
    expect(personRefusals(office)).toEqual([])
    expect(personRefusals(null)).toEqual(['NOT_OFFICE'])
    expect(personRefusals({ ...office, audience: 'PARTNER', status: 'SUSPENDED', reaches: false })).toEqual(['NOT_OFFICE'])
    expect(personRefusals({ ...office, status: 'SUSPENDED' })).toEqual(['NOT_ACTIVE'])
    expect(personRefusals({ ...office, reaches: false })).toEqual(['NO_REACH'])
    expect(personRefusals({ ...office, status: 'DEACTIVATED', reaches: false })).toEqual(['NOT_ACTIVE', 'NO_REACH'])
  })

  it('takes a backup only beside a designer, and never the same person', () => {
    expect(slotRefusals({ designerId: null, backupId: null })).toEqual([])
    expect(slotRefusals({ designerId: 'u1', backupId: null })).toEqual([])
    expect(slotRefusals({ designerId: 'u1', backupId: 'u2' })).toEqual([])
    expect(slotRefusals({ designerId: null, backupId: 'u2' })).toEqual(['BACKUP_ALONE'])
    expect(slotRefusals({ designerId: 'u1', backupId: 'u1' })).toEqual(['SAME_PERSON'])
  })

  it('shows a named person as still reaching the customer, or why not ("No longer reaches Brand Alpha")', () => {
    expect(designerState(office)).toBe('OK')
    expect(designerState({ ...office, reaches: false })).toBe('NO_REACH')
    expect(designerState({ ...office, status: 'SUSPENDED' })).toBe('NOT_ACTIVE')
    expect(designerState(null)).toBe('NOT_ACTIVE')
    expect(designerWords('NO_LONGER_REACHES', 'Brand Alpha')).toEqual({ it: 'Non raggiunge più Brand Alpha', en: 'No longer reaches Brand Alpha' })
    for (const refusal of DESIGNER_REFUSALS) for (const locale of ['it', 'en'] as const) expect(DESIGNER_WORDS[refusal][locale], `${refusal} ${locale}`).toBeTruthy()
  })

  it('tells the brand one display name: the designer’s while active, else the backup’s, else none', () => {
    const giulia = { name: 'Giulia Verdi', active: true }
    const marta = { name: 'Marta Bianchi', active: true }
    expect(portalDesignerName({ designer: giulia, backup: marta })).toBe('Giulia Verdi')
    expect(portalDesignerName({ designer: { ...giulia, active: false }, backup: marta })).toBe('Marta Bianchi')
    expect(portalDesignerName({ designer: { ...giulia, active: false }, backup: { ...marta, active: false } })).toBeNull()
    expect(portalDesignerName({ designer: null, backup: null })).toBeNull()
  })
})
// ---- end B-CP-078
