import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../lib/record-thread/parts/testing'
import { designScreen as mailScreen } from './home/mail-to-sort/fixtures'
import { MailToSortView } from './home/mail-to-sort/view/MailToSortView'
import { designScreen as inboxScreen } from './home/mail/team-inbox/fixtures'
import { designScreen as searchScreen } from './search/fixtures'
import { SearchResultsView } from './search/view/SearchResultsView'
import { designScreen as usersScreen } from './admin/users/fixtures'
import { UsersView } from './admin/users/view/UsersView'

/**
 * gh-b-33 (glitch hunt 2026-12-07, S2's visual review, lane BASE's page rows): what the shots showed and the code still did.
 *   V01-P03 audit: "50 entries shown of 50 read" on the card's border; "changed EmailOutbound …" (the code's names).
 *   V01-P06 a company: its two switches ~1 250 px from their words.   V01-P08 the mail domain: "— · Conversations".
 *   V01-P19 a role: 30+ area lines in one narrow column, the intro on "Audience".   V01-P21 users: an empty grey tab pill.
 *   V01-P26 search: "The index has no records yet" on a full index; a lone "—" and a greyed "Select" before a search.
 *   V02-P08 a KPI: "Not built yet" under "Not built yet: …", "341 days of the period are not built yet".
 *   V02-P11 mail to sort: a refusal as a red error with Try again; "None yet" to a person who is in no team inbox.
 *   V13-P40 the portal's sign-in: the main button's words at its left edge.
 * No DOM here (environment node): CSS is pinned in the source, the states are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): string => readFileSync(new URL(`../../messages/${lang}/${file}.json`, import.meta.url), 'utf8')
const caseOf = <M,>(screen: { cases: readonly { id: string; model: M }[] }, id: string): M => screen.cases.find((item) => item.id === id)!.model

describe('gh-b-33 — Admin', () => {
  it('audit: the count line keeps the story’s 16 px; a record type with no words is said in words', () => {
    expect(source('./admin/audit/audit.css')).toMatch(/\.fw-adm-audit-countline \{[^}]*padding: var\(--nds-space-12\) var\(--nds-space-16\) 0;/)
    expect(source('./admin/audit/view/AuditView.tsx')).toContain('const words = fieldWords(recordType)')
    for (const lang of ['en', 'it'] as const) for (const type of ['EmailOutbound', 'FloorSession', 'NumberBlock', 'PortalSignInCode', 'Session']) expect(words(lang, 'admin-audit')).toContain(`"${type}": "`)
  })

  it('a company’s wide switches stay beside their words; a role’s areas run in columns with the stack’s gap', () => {
    const css = source('./admin/shared/admin.css')
    expect(css).toMatch(/\.fw-adm-toggles\.fw-adm-form-wide \.fw-adm-toggle-row \{\s*max-width: 360px;/)
    expect(css).toMatch(/\.fw-adm-guards\.fw-adm-areas \{[^}]*grid-template-columns: repeat\(auto-fill, minmax\(220px, 1fr\)\);/)
    const role = source('./admin/roles/view/RoleRecordView.tsx')
    expect(role).toContain('<div className="fw-adm-stack fw-adm-role-plain">')
    expect(role).toContain('<ul className="fw-adm-guards fw-adm-areas">')
  })

  it('the mail domain line never starts with a bare "—"', () => {
    expect(source('./admin/connections/mail/view/MailDomainSection.tsx')).toContain("[company, t(`mail.kind.${identity.kind}`)].filter(Boolean).join(' · ')")
  })

  it('users: no audience switch for a person who may see none of the lists; the switch as before otherwise', () => {
    const office = caseOf(usersScreen, 'office')
    const none = { ...office, can: { ...office.can, viewUsers: false, viewWorkers: false }, partners: null }
    expect(render(createElement(UsersView, { model: none }))).not.toContain('class="nds-seg')
    expect(render(createElement(UsersView, { model: office }))).toContain('class="nds-seg')
  })
})

describe('gh-b-33 — search', () => {
  it('before a search: nothing said of the index, no count line, no Select; with an answer, the index time', () => {
    const start = render(createElement(SearchResultsView, { model: caseOf(searchScreen, 'start') }))
    expect(textOf(start)).not.toContain('The index has no records yet')
    expect(textOf(start)).not.toMatch(/(^| )— /)
    expect(textOf(start)).not.toContain('Select')
    const ready = render(createElement(SearchResultsView, { model: caseOf(searchScreen, 'results') }))
    expect(textOf(ready)).toContain('Index updated')
    expect(textOf(render(createElement(SearchResultsView, { model: { ...caseOf(searchScreen, 'results'), asOf: null } })))).toContain('The index has no records yet')
  })
})

describe('gh-b-33 — Today', () => {
  it('a KPI that is not built says it once and counts no missing days', () => {
    const tab = source('./home/kpis/view/DefinitionTab.tsx')
    expect(tab).toContain(") : problem ? undefined : (\n                    t('now.neverBuilt')")
    expect(tab).toContain("value.missingDays > 0 && problem?.key !== 'problem.NOT_BUILT'")
  })

  it('mail to sort without the right: one refusal, no filter, no Try again', () => {
    const html = render(createElement(MailToSortView, { model: caseOf(mailScreen, 'refused') }))
    expect(textOf(html)).toContain('You may not sort mail of this company.')
    expect(textOf(html)).not.toContain('Try again')
    expect(html).not.toContain('class="nds-seg')
    const error = render(createElement(MailToSortView, { model: caseOf(mailScreen, 'error') }))
    expect(textOf(error)).toContain('Try again')
  })

  it('team inboxes: "None of yours" to a person who may not keep them, "None yet" to one who may', () => {
    expect(textOf(render(createElement(MailToSortView, { model: caseOf(inboxScreen, 'not-in') })))).toContain('None of yours')
    expect(textOf(render(createElement(MailToSortView, { model: caseOf(inboxScreen, 'no-inboxes') })))).toContain('None yet')
  })
})

describe('gh-b-33 — the portal’s sign-in', () => {
  it('the full-width main button says its words in the middle', () => {
    expect(source('../portal/signin/signin.css')).toMatch(/\.fw-psi-actions \.nds-btn\.block \{\s*justify-content: center;\s*text-align: center;/)
  })
})
