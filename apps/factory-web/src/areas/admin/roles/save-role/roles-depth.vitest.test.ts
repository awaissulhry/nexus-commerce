import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { ROLES } from '../../shared/fixtures'
import { scopeWords } from '../../shared/model' // B-TH-232
import { scanText } from '../../../../lib/testing/brand-scan' // B-TH-232
import { BRAND_ALPHA } from '../../../../lib/testing/two-brands' // B-TH-232
import { ALWAYS_RULES, holdersOf } from '../model' // B-TH-232
import type { RoleTemplate } from '../new-role/api'
import { copyName, createProblem, newRoleErrors, offeredTemplates, slugOf, templateHeld } from '../new-role/model'
import { asksTwoFactor, bodyOf, draftDiff, draftOf, editHeld, grainToggled, refusalWords, reviewRows, saveProblem, toggled, type RoleReview } from './model'
import type { Grain } from '../../shared/api' // B-CP-011
// ---- B-TH-269: the role on RecordFrame (tabs 4 → 3, the docked thread) ----
import { readFileSync } from 'node:fs'
import type { ComponentType } from 'react'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen as rolesScreen } from '../fixtures'
import { ROLE_MERGED_TABS, ROLE_TABS, ROLE_THREAD_RIGHTS, roleTabOf, roleThreadMounted } from '../model'
import { showsOnArrival } from '../../../_shared/record-frame/model' // owb-of-f2

/** B-W2b-413: New role and Change role, pure (PLT-031). */

const t = createTranslator('en', CATALOGUE.en['admin-security-depth'] ?? {})
const template = (key: string, over: Partial<RoleTemplate> = {}): RoleTemplate => ({ key, name: key, description: null, audience: 'office', requireMfa: false, permissions: [], grains: [], copyable: true, ...over })

describe('new role', () => {
  it('offers office templates, the copyable first; says why one is held', () => {
    const templates = [template('owner', { copyable: false }), template('planner'), template('operator', { audience: 'floor' }), template('finance', { copyable: false })]
    expect(offeredTemplates(templates).map((item) => item.key)).toEqual(['planner', 'owner', 'finance'])
    expect(templateHeld(templates[0]!)).toBe('newRole.held.owner')
    expect(templateHeld(templates[3]!)).toBe('newRole.held.beyond')
    expect(templateHeld(templates[1]!)).toBeNull()
    expect(newRoleErrors({ basedOn: 'owner', name: ' ' }, templates)).toEqual({ basedOn: 'newRole.error.basedOn', name: 'newRole.error.name' })
    expect(newRoleErrors({ basedOn: 'planner', name: 'Planner (copy)' }, templates)).toEqual({})
    expect(copyName('Planner', 'copy')).toBe('Planner (copy)')
  })

  it('a slug from the name, unique among the tenant’s keys', () => {
    expect(slugOf('Planner (copy)', [])).toBe('planner_copy')
    expect(slugOf('Planner (copy)', ['custom.planner_copy'])).toBe('planner_copy_2')
    expect(slugOf('Responsabilità qualità', [])).toBe('responsabilita_qualita')
    expect(slugOf('2nd shift', [])).toBe('role_2nd_shift')
    expect(slugOf('!!', [])).toBe('role')
    expect(createProblem(new ApiError('forbidden', 403, 'forbidden', 'x', null, [{ path: 'body/permissions/invoices.issue/beyondYou' }]))).toBe('newRole.problem.beyond')
    expect(createProblem(new ApiError('conflict', 409, 'conflict', 'x'))).toBe('newRole.problem.taken')
  })
})

describe('change role', () => {
  const copy = ROLES[5]!
  it('the draft’s difference, and two-factor asked once it sees costs', () => {
    const draft = grainToggled(toggled(toggled(draftOf(copy), 'invoices.view', true), 'quotes.manage', false), 'cost', true)
    expect(draftDiff(copy, draft)).toMatchObject({ added: ['invoices.view'], removed: ['quotes.manage'], grainsAdded: ['cost'], count: 3 })
    expect(bodyOf({ requireMfa: false }, draft).requireMfa).toBe(true)
    expect(bodyOf({ requireMfa: true }, draft).requireMfa).toBeUndefined()
    expect(draft.grains).toEqual(['price', 'cost', 'margin'])
  })

  it('B-CP-011 (Owner O6): a role that sees prices only asks for two-factor too', () => {
    const pricesOnly = { permissions: ['invoices.view'], grains: ['price'] as Grain[] }
    expect(asksTwoFactor(['price'])).toBe(true)
    expect(asksTwoFactor(['wages', 'pay'])).toBe(false)
    expect(bodyOf({ requireMfa: false }, pricesOnly).requireMfa).toBe(true)
    expect(bodyOf({ requireMfa: false }, { permissions: ['invoices.view'], grains: [] }).requireMfa).toBeUndefined()
  })

  it('who may change it', () => {
    expect(editHeld({ system: true }, { manage: true, heldByMe: false })).toBe('saveRole.held.readyMade')
    expect(editHeld({ system: false, archivedAt: '2026-11-01T00:00:00.000Z' }, { manage: true, heldByMe: false })).toBe('saveRole.held.archived')
    expect(editHeld({ system: false }, { manage: false, heldByMe: false })).toBe('saveRole.held.right')
    expect(editHeld({ system: false }, { manage: true, heldByMe: true })).toBe('saveRole.held.mine')
    expect(editHeld({ system: false }, { manage: true, heldByMe: false })).toBeNull()
  })

  it('the review as rows (raises marked) and refusals in words', () => {
    const review: RoleReview = { version: 2, permissionsAdded: ['invoices.view'], permissionsRemoved: ['quotes.manage'], grainsAdded: ['cost'], grainsRemoved: [], requireMfa: { before: false, after: true }, raises: true, asksFreshCode: true, holders: 4, refusals: [] }
    const rows = reviewRows(review, { permission: (name) => name, risky: () => false, grain: (grain) => grain, t })
    expect(rows.map((row) => [row.id, row.raise])).toEqual([
      ['add:invoices.view', true],
      ['remove:quotes.manage', false],
      ['grain:cost', true],
      ['mfa', false],
    ])
    expect(refusalWords('body/permissions/invoices.view/beyondYou')).toEqual({ key: 'saveRole.refusal.beyondPermission', subject: { permission: 'invoices.view' } })
    expect(refusalWords('roles/ROLE_ARCHIVED').key).toBe('saveRole.refusal.archived')
    expect(refusalWords('body/requireMfa/lockOut').key).toBe('saveRole.refusal.mfaRule')
    expect(saveProblem(new ApiError('conflict', 409, 'conflict', 'x')).key).toBe('saveRole.problem.stale')
    expect(saveProblem(new ApiError('forbidden', 403, 'forbidden', 'x', null, [{ path: 'roles/held' }])).key).toBe('saveRole.problem.refused')
  })
})

// ── B-TH-232 (threads plan decision 17, WALL-G11, W27: the office side of the wall in words) ──
describe('B-TH-232 the role screen says plainly what a customer limit covers', () => {
  const words = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale].admin ?? {})
  // Agreement T4 with the production lane (B-PR-08a part 2, #1557: work orders and quality records follow the customer limit).
  it('every role’s Scope rules hold “A customer limit covers customer records and production”, with what it does not limit, in it and en', () => {
    expect(ALWAYS_RULES).toContain('customerLimit')
    expect(words('en')('role.rule.customerLimit.title')).toBe('A customer limit covers customer records and production')
    expect(words('it')('role.rule.customerLimit.title')).toBe('Un limite per clienti vale per i dati dei clienti e per la produzione')
    for (const locale of ['it', 'en'] as const) {
      const t = words(locale)
      for (const rule of ALWAYS_RULES) {
        expect(t(`role.rule.${rule}.title`), `${locale} ${rule}`).not.toMatch(/^role\.rule\./)
        expect(t(`role.rule.${rule}.why`), `${locale} ${rule}`).not.toMatch(/^role\.rule\./)
      }
    }
    // It says what production follows the limit, what needs every customer and what stays unlimited (decision 17: no full
    // office wall), never a customer's name; work orders are no longer called unlimited (#1557).
    const why = words('en')('role.rule.customerLimit.why')
    expect(why).toMatch(/in production only their work orders, cutting, scans, quality records and threads/)
    expect(why).toMatch(/need every customer/)
    expect(why).toMatch(/Styles and materials are not limited by customer/)
    expect(why).not.toMatch(/work orders and production boards are not limited/i)
    expect(words('it')('role.rule.customerLimit.why')).toMatch(/in produzione, solo i loro ordini di produzione/)
    for (const locale of ['it', 'en'] as const) expect(scanText(words(locale)('role.rule.customerLimit.why'), BRAND_ALPHA)).toEqual([])
  })

  it('a holder limited to some customers never reads as every company alone: “· 2 customers only”', () => {
    const t = words('en')
    const customers = (count: number) => t('scope.customers', { count })
    const companies = [{ id: 'c1', name: 'Made-up Factory', sites: [] }]
    expect(scopeWords({ allCompanies: true, companyIds: [], siteIds: [], partyIds: ['p1', 'p2'] }, companies, t('scope.all'), customers)).toBe(`${t('scope.all')} · 2 customers only`)
    expect(scopeWords({ allCompanies: false, companyIds: ['c1'], siteIds: [], partyIds: ['p1'] }, companies, t('scope.all'), customers)).toBe('Made-up Factory · 1 customer only')
    expect(scopeWords({ allCompanies: true, companyIds: [], siteIds: [], partyIds: [] }, companies, t('scope.all'), customers)).toBe(t('scope.all'))
    // Without the words (an older caller): as before.
    expect(scopeWords({ allCompanies: true, companyIds: [], siteIds: [], partyIds: ['p1'] }, companies, t('scope.all'))).toBe(t('scope.all'))
  })

  it('the Users tab reads each holder’s customers from the assignment', () => {
    const role = ROLES[0]!
    const user = { id: 'u1', email: 'made-up@example.com', displayName: 'Made-up person', locale: 'en', status: 'ACTIVE', roles: [{ assignmentId: 'a1', roleId: role.id, roleKey: role.key, roleName: role.name, allCompanies: true, companyIds: [], siteIds: [], partyIds: ['p1', 'p2'], validTo: null }], mfaEnabled: false, lastSignInAt: null } as unknown as Parameters<typeof holdersOf>[1][number]
    expect(holdersOf(role, [user])[0]!.scope.partyIds).toEqual(['p1', 'p2'])
  })
})
// ── end B-TH-232 ──

// ── B-TH-269 (threads plan TH-6; 08-tabs O-ADM-ROLE; the rule of picture 38): the role on RecordFrame ──
describe('B-TH-269 the role on RecordFrame — Permissions · Scope rules · Users, the thread docked (notes only, roles.view)', () => {
  const screen = rolesScreen as unknown as DesignScreen<unknown>
  const draw = (id: string, locale: 'it' | 'en' = 'en') => {
    const found = screen.cases.find((item) => item.id === id)
    if (!found) throw new Error(`no case ${id}`)
    return renderView(screen.view as ComponentType<{ model: unknown }>, found.model, locale)
  }
  const dockOf = (html: string) => html.slice(html.indexOf('class="fw-rcf-dock"'))

  it('three tabs; every old ?tab= keeps working (R-8): Activity → Permissions with the thread opened', () => {
    expect(ROLE_TABS).toEqual(['permissions', 'rules', 'users'])
    expect(ROLE_MERGED_TABS).toEqual({ activity: 'permissions' })
    for (const tab of ROLE_TABS) expect(roleTabOf(tab)).toBe(tab)
    expect(roleTabOf('activity')).toBe('permissions')
    expect(roleTabOf('constructor')).toBe('permissions')
    expect(roleTabOf(null)).toBe('permissions')
    const html = draw('role-thread')
    for (const tab of ROLE_TABS) expect(html).toContain(`?tab=${tab}`)
    expect(html).not.toContain('?tab=activity')
    for (const word of ['Permissions', 'Scope rules', 'Users']) expect(textOf(html)).toContain(word)
    for (const word of ['Permessi', 'Regole di ambito', 'Utenti']) expect(textOf(draw('role-thread', 'it'))).toContain(word)
  })

  it('the thread is mounted only with threads.read AND roles.view (B-TH-005: the API gates Role threads by roles.view)', () => {
    expect(ROLE_THREAD_RIGHTS).toEqual(['threads.read', 'roles.view'])
    expect(roleThreadMounted(new Set(['threads.read', 'roles.view']))).toBe(true)
    expect(roleThreadMounted(new Set(['threads.read']))).toBe(false)
    expect(roleThreadMounted(new Set(['roles.view']))).toBe(false)
    const container = readFileSync(new URL('../RoleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('roleThreadMounted(held)')
  })

  // owb-of-f2 (F2, pin moved: owb-of-lm16 #2185, the prototype's truth — every record page's chat is closed on arrival): the ONE thread
  // is still docked beside every tab, closed until the band's Chat (it controls that dock), ⌘J or the address (?thread=, the old
  // ?tab=activity) opens it there; a static render shows the arrival, so it pins the closed dock and the doors that open it.
  it('ONE thread docked beside every tab (closed on arrival; Chat, ⌘J or ?thread= opens it there), its "⋯" (R-ACT) on each; no Activity tab, no record panels, no dock hook', () => {
    for (const id of ['role-thread', 'role-rules', 'role-users', 'w2b-413-role-edit']) {
      const html = draw(id)
      expect(html.match(/class="fw-rcf-dock"/g)?.length, id).toBe(1)
      expect(html, id).toContain('aria-label="Thread tools"')
      expect(html, id).not.toContain('fw-rp-tabs')
      expect(html, id).not.toContain('fw-adm-record-dock')
      // Beside the tab: the tab's body and the dock in the same frame; closed on arrival, the Chat button not pressed and naming it.
      const frame = html.slice(html.indexOf('class="fw-rcf has-thread'))
      expect(html, id).toContain('class="fw-rcf has-thread is-hidden"')
      expect(frame.indexOf('class="fw-rcf-body"'), id).toBeGreaterThan(-1)
      expect(frame.indexOf('class="fw-rcf-body"'), id).toBeLessThan(frame.indexOf('class="fw-rcf-dock"'))
      const dockId = /<aside id="([^"]+)" class="fw-rcf-dock"/.exec(html)?.[1]
      expect(dockId, id).toBeTruthy()
      const chat = /<button[^>]*aria-keyshortcuts="Meta\+J Control\+J"[^>]*>/.exec(html)?.[0] ?? ''
      expect(chat, id).toContain(`aria-controls="${dockId}"`)
      expect(chat, id).toContain('aria-pressed="false"')
    }
    // The address opens it on arrival (the frame's own rule, chat-closed.vitest): ?thread=…, and the old Activity tab (R-8).
    expect(showsOnArrival('?thread=open')).toBe(true)
    expect(showsOnArrival('?tab=activity')).toBe(true)
    expect(showsOnArrival('?tab=rules')).toBe(false)
    const container = readFileSync(new URL('../RoleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toMatch(/<OfficeRecordThread docked record=\{record\}[^>]*party=\{null\}/)
    expect(container).not.toContain('useThreadDock')
    expect(container).not.toContain('useRecordTab')
    const view = readFileSync(new URL('../view/RoleRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("from '../../../_shared/record-frame/RecordFrame'")
    expect(view).not.toContain("from '../../shared/view/RecordFrame'")
    expect(view).not.toContain("tab === 'activity'")
  })

  it('without roles.view: no thread, no Thread button', () => {
    const html = draw('role-no-thread')
    expect(html).not.toContain('class="fw-rcf-dock"')
    expect(html).not.toContain('aria-label="Thread tools"')
  })

  it('W03: an admin thread has no outside party — notes only, no "Reply to", no e-mail', () => {
    const dock = textOf(dockOf(draw('role-thread')))
    expect(dock).not.toMatch(/Reply to (?!the customer)/)
    expect(dock).not.toMatch(/@[a-z0-9-]+\.example/)
  })

  it('ONE pill in the band; every banner in the one notice of the body column, never above the thread', () => {
    const html = draw('role-custom')
    const dockAt = html.indexOf('class="fw-rcf-dock"')
    expect(html.indexOf('class="fw-rcf-notices')).toBeGreaterThan(-1)
    expect(html.indexOf('class="fw-rcf-notices')).toBeLessThan(dockAt)
    expect(dockOf(html)).not.toContain('fw-rcf-notices')
    // An archived copy's one step is Restore (the band's primary); Archive lives in the band's ⋯.
    expect(textOf(draw('w2b-413-role-archived'))).toContain('Restore')
    expect(readFileSync(new URL('../view/RoleRecordView.tsx', import.meta.url), 'utf8')).toMatch(/id: 'archive'/)
  })
})
// ── end B-TH-269 ──
