import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { BandSlotContext } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, bandRule, chipClassesOf, chipsOf, fromBand, inOrder, linesOf, mainOf, PANEL, PRINT, unflaggedOf } from '../_shared/record-frame/band-testing'
import { designScreen as companiesScreen } from './companies/fixtures'
import { designScreen as connectionsScreen } from './connections/fixtures'
import { providerNameParts, type ConnectionRecordModel } from './connections/model'
import { ConnectionRecordView } from './connections/record/view/ConnectionRecordView'
import { designScreen as devicesScreen } from './devices/fixtures'
import { designScreen as rolesScreen } from './roles/fixtures'
import { designScreen as sitesScreen } from './sites/fixtures'
import { designScreen as personScreen } from './users/record/fixtures'

/**
 * owr-b-6a (BASE; plan § 3 D12 "one band rule for every record", brief owr-b-6 § 1 R1–R11, § 3 rows 7–13) — the seven admin records on
 * the design band of prototype ui.js:164-168: back · the name · its code / e-mail / kind and site as plain words (`ref`) · ONE pill · the
 * chips (each the design's flag in its tone, the shared chipClassOf: `fw-band-chip is-<tone>`; no button in a chip) · ONE main · ONE ⋯ after it (the page's lines
 * only — owr-b-21: no Print, no Keyboard line). No Chat of its own (each names its record: with the office chat panel no Chat in the band), no picture, no
 * People, no Live word; every state before the read draws the same design band. Role, user and worker get the admin's "More" words.
 */

const seen = vi.hoisted(() => ({ frames: [] as RecordFrameProps[] }))
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.frames.push(props)
      return createElement(actual.RecordFrame, props)
    },
  }
})
// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger, so the band's lines read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement('ul', null, items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label))),
    )
  return { ...actual, Menu }
})

interface Screen {
  readonly view: unknown
  readonly cases: readonly { readonly id: string; readonly model: unknown }[]
}
function caseOf(screen: Screen, id: string): unknown {
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found.model
}
/** A design case drawn as the office draws it; the band the page handed the frame and the ids of its ⋯ lines, in order. */
function draw(screen: Screen, id: string, options: { panel?: boolean } = {}): { html: string; frame: RecordFrameProps; band: RecordBand; lines: string[] } {
  seen.frames.length = 0
  let node: ReactNode = createElement(screen.view as ComponentType<{ model: unknown }>, { model: caseOf(screen, id) })
  if (options.panel) node = createElement(ChatPanelContext.Provider, { value: PANEL }, node)
  const html = render(node)
  const frame = seen.frames.at(-1)!
  return { html, frame, band: frame.band, lines: (frame.band.more ?? []).filter((line) => !line.separator).map((line) => line.id) }
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** owr-b-28: the band's ONE main control — the first button or link from the main's place on; '' with no main. */
const mainControlOf = (band: string): string => {
  const at = band.indexOf('class="fw-rcf-primary"')
  return at < 0 ? '' : (band.slice(at).match(/<(?:button|a)\b[^>]*>/)?.[0] ?? '')
}

const PAGES = [
  { page: 'company', screen: companiesScreen, ready: 'record-thread', preRead: ['record-loading', 'record-not-found'], type: 'Company', ref: true },
  { page: 'connection', screen: connectionsScreen, ready: 'record-dock', preRead: ['record-loading', 'record-not-found'], type: 'IntegrationAccount', ref: true },
  { page: 'device', screen: devicesScreen, ready: 'device-thread', preRead: ['device-not-found'], type: 'Device', ref: true },
  { page: 'role', screen: rolesScreen, ready: 'role-thread', preRead: ['role-not-found'], type: 'Role', ref: false },
  { page: 'site', screen: sitesScreen, ready: 'thread', preRead: ['loading', 'not-found'], type: 'Site', ref: true },
  { page: 'user', screen: personScreen, ready: 'thread-closed', preRead: ['loading', 'not-found'], type: 'User', ref: true },
  { page: 'worker', screen: personScreen, ready: 'worker-thread-closed', preRead: ['worker-not-found'], type: 'Worker', ref: false },
] as const

describe('owr-b-6a — every admin record: the design band and its rule', () => {
  for (const row of PAGES) {
    it(`${row.page}: the design band (never the old header) · ONE pill · at most ONE main · ⋯ after it · no Live part · no button in a chip`, () => {
      const { html } = draw(row.screen, row.ready)
      const rule = bandRule(html)
      expect(rule.design, row.page).toBe(true)
      expect(html, row.page).not.toContain('fw-rcf-hdr')
      expect(rule.pills, row.page).toBe(1)
      expect(rule.mains, row.page).toBeLessThanOrEqual(1)
      expect(rule.menuAfterMain, row.page).toBe(true)
      expect(rule.live, row.page).toBe(false)
      expect(chipsOf(bandOf(html)), row.page).not.toContain('<button')
      expect(chipsOf(bandOf(html)), row.page).not.toContain('fw-adm-tags') // the old chip box is gone
      expect(unflaggedOf(chipsOf(bandOf(html))), row.page).toEqual([]) // the status and every chip: `fw-band-chip is-<tone>`
      expect(chipsOf(bandOf(html)), row.page).toContain('fw-band-chip is-')
    })

    // owr-b-22b (B2; brief owr-b-22, the band diet): the chips are the ONE status + at most 2 state flags, and no plain words or links
    // among them (they left for the plain line or the page's body).
    it(`${row.page}: owr-b-22b — the ONE pill + at most 2 state flags; no plain word, no link among the chips`, () => {
      const chips = chipsOf(bandOf(draw(row.screen, row.ready).html))
      expect(chipClassesOf(chips).length, row.page).toBeLessThanOrEqual(3)
      expect(chips.match(/class="nds-pill /g), row.page).toHaveLength(1)
      expect(chips, row.page).not.toContain('<a ')
      expect(chips, row.page).not.toContain('fw-adm-hint')
      expect(chips, row.page).not.toMatch(/<span>[^<]+<\/span>/) // no bare words (the company's trade name, the site's kind) beside the flags
    })

    it(`${row.page}: the band object — design, the admin's More words; no chatInBand, no picture, no People${row.ref ? '; the sub-part is the plain words' : ''}`, () => {
      const { band } = draw(row.screen, row.ready)
      expect(band.design, row.page).toBe(true)
      expect(band.moreLabel, row.page).toBeTruthy()
      expect(band.chatInBand, row.page).toBeUndefined()
      expect(band.picture, row.page).toBeUndefined()
      expect(band.people, row.page).toBeUndefined()
      if (row.ref) expect(band.ref, row.page).toBeTruthy()
    })

    it(`${row.page}: every state before the read draws the same design band`, () => {
      for (const id of row.preRead) {
        const { html, band } = draw(row.screen, id)
        expect(band.design, `${row.page} ${id}`).toBe(true)
        expect(band.moreLabel, `${row.page} ${id}`).toBeTruthy()
        expect(bandOf(html), `${row.page} ${id}`).toContain('class="fw-rcf-dband')
      }
    })

    it(`${row.page}: names its record (${row.type}); with the office chat panel no Chat in its band`, () => {
      expect(draw(row.screen, row.ready).frame.record, row.page).toEqual({ type: row.type, id: expect.any(String) })
      const band = bandOf(draw(row.screen, row.ready, { panel: true }).html)
      expect(band, row.page).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
      expect(textOf(band), row.page).not.toMatch(/\bChat\b|\bThread\b/)
    })
  }

  it('no thread (no right): no record named, so the frame keeps today\'s rule for it', () => {
    for (const [screen, id] of [
      [companiesScreen, 'record-no-thread'],
      [connectionsScreen, 'record-no-thread'],
      [devicesScreen, 'device-no-thread'],
      [rolesScreen, 'role-no-thread'],
      [sitesScreen, 'no-thread'],
      [personScreen, 'no-thread'],
      [personScreen, 'worker-no-thread'],
    ] as const) {
      expect(draw(screen, id).frame.record, id).toBeUndefined()
    }
  })

  it('the person pages keep their thread docked CLOSED (B-TH-269, R-10): `closed: true` stays', () => {
    for (const file of ['./users/record/view/UserRecordView.tsx', './users/record/view/WorkerRecordView.tsx']) expect(source(file), file).toMatch(/closed: true/)
    expect(draw(personScreen, 'thread-closed').frame.closed).toBe(true)
  })
})

describe('owr-b-6a — each admin record: its parts and where the old band parts went', () => {
  it('company: the legal name the title, the code the plain words (no code box in the title); New site the main; Put it away the one ⋯ line', () => {
    const { band, html, lines } = draw(companiesScreen, 'record-thread')
    expect(typeof band.title).toBe('string')
    expect(bandOf(html).slice(0, bandOf(html).indexOf('class="fw-rcf-dref"'))).not.toContain('fw-adm-code')
    expect(mainOf(bandOf(html))).toMatch(/\S/)
    expect(lines).toEqual(['putAway'])
    expect(draw(companiesScreen, 'record-read-only').lines).toEqual([])
    expect(draw(companiesScreen, 'record-away').lines).toEqual([])
  })

  // owr-b-22b (B2/B3): the company's chips = ONE status + the invoicing flag "n things missing" — only while invoicing waits on something
  // (B2: a flag only while true); a company ready to invoice draws the pill alone, and its Legal tab says so (the invoicing card's
  // Readiness banner). The trade name (plain words) left the band — the Legal tab's "Trade name" (Identity card, the form's field).
  it('company: owr-b-22b — ready to invoice: the pill alone, the readiness in the Legal tab; not ready: the pill + "n things missing"', () => {
    const ready = caseOf(companiesScreen, 'record-thread') as { model: { company: { tradeName: string | null; invoicing: { ready: boolean } } } }
    expect(ready.model.company.invoicing.ready).toBe(true)
    const { html } = draw(companiesScreen, 'record-thread')
    const band = bandOf(html)
    const chips = chipsOf(band)
    expect(chipClassesOf(chips)).toHaveLength(1)
    expect(chips).not.toContain('class="nds-tag ')
    expect(textOf(chips)).not.toMatch(/Ready to invoice|things? missing/)
    expect(textOf(fromBand(html).slice(band.length))).toContain('Ready to issue invoices')
    if (ready.model.company.tradeName) expect(textOf(chips)).not.toContain(ready.model.company.tradeName)
    const missing = caseOf(companiesScreen, 'record-not-ready') as { model: { company: { invoicing: { ready: boolean; issues: readonly unknown[] } } } }
    expect(missing.model.company.invoicing.ready).toBe(false)
    const notReady = chipsOf(bandOf(draw(companiesScreen, 'record-not-ready').html))
    expect(chipClassesOf(notReady)).toHaveLength(2)
    expect(notReady).toMatch(/class="nds-tag warning[^"]*fw-band-chip is-yellow/)
    expect(textOf(notReady)).toContain(`${missing.model.company.invoicing.issues.length} things missing`)
    const view = source('./companies/view/CompanyRecordView.tsx')
    expect(view).not.toContain("t('org.invoicing.ready')")
    expect(view).not.toContain('{company.tradeName && <span>{company.tradeName}</span>}')
    expect(view).toContain("{ label: t('company.field.tradeName'), value: dash(company.tradeName) }")
    expect(view).toContain("{text('tradeName', t('company.field.tradeName'))}")
  })

  // owr-b-22b (B2/B4): the site's kind ("Plant") is no state flag — it left the chips for the ONE plain line, after the code.
  it('site: owr-b-22b — the chips are the ONE pill; the kind is in the plain words after the code', () => {
    const { html, band } = draw(sitesScreen, 'thread')
    expect(chipClassesOf(chipsOf(bandOf(html)))).toHaveLength(1)
    expect(typeof band.ref).toBe('string')
    expect(String(band.ref)).toMatch(/^\S+ · \S/)
    expect(source('./sites/view/SiteRecordView.tsx')).toContain("ref: [site.code, t(`org.kind.${site.kind}`)].join(' · '),")
    expect(source('./sites/view/SiteRecordView.tsx')).not.toContain('meta: <span>{t(`org.kind.${site.kind}`)}</span>')
  })

  it('site: Add station the ONE main; Add line the TOP line of the ⋯ (held with the same reason), Archive after it', () => {
    const { html, lines, band } = draw(sitesScreen, 'thread')
    expect(bandRule(html).mains).toBe(1)
    expect(lines[0]).toBe('line')
    expect(lines.indexOf('archive')).toBeGreaterThan(0)
    expect(bandOf(html)).not.toContain('fw-adm-actions')
    const archived = draw(sitesScreen, 'archived')
    expect(archived.band.more?.find((line) => line.id === 'line')?.disabled).toBe(true)
    expect(archived.lines).not.toContain('archive')
    expect(band.back).toBeTruthy() // the company's legal name, as today
  })

  it('device: New code the main; "kind · site" the plain words; the in-use chip only while it is in use', () => {
    expect(mainOf(bandOf(draw(devicesScreen, 'device-thread').html))).toMatch(/\S/)
    expect(chipsOf(bandOf(draw(devicesScreen, 'device-in-use').html))).toMatch(/class="nds-tag /)
  })

  // owr-b-22b (B2/B3): a role's chips are its ONE kind pill; its audience and "Ready-made role │ Custom copy of …" are no state flags —
  // they are the Permissions tab's facts (Audience · Based on), at the head of its first card.
  it('role: owr-b-22b — the ONE pill and no other chip; Audience and Based on are the Permissions tab\'s facts', () => {
    for (const id of ['role-thread', 'role-custom']) {
      const { html } = draw(rolesScreen, id)
      const band = bandOf(html)
      expect(chipClassesOf(chipsOf(band)), id).toHaveLength(1)
      expect(textOf(chipsOf(band)), id).not.toMatch(/Ready-made role|Custom copy of|\bOffice\b|\bFloor\b/)
      const body = fromBand(html).slice(band.length)
      expect(inOrder(textOf(body), ['What this role can do', 'Audience', 'Based on']), id).toBe(true)
    }
    const view = source('./roles/view/RoleRecordView.tsx')
    expect(view).toContain('<RoleFacts model={model} />')
    expect(view).not.toContain("t('role.copyOf'")
    for (const lang of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${lang}/admin.json`, import.meta.url), 'utf8')) as { role: Record<string, unknown> }
      expect(words.role.copyOf, lang).toBeUndefined()
    }
  })

  it('role: Restore the main of an archived copy; Archive a ⋯ line (danger) of a custom one', () => {
    const archived = draw(rolesScreen, 'w2b-413-role-archived')
    expect(bandRule(archived.html).mains).toBe(1)
    const custom = draw(rolesScreen, 'role-custom')
    if (custom.lines.length > 0) expect(custom.band.more?.find((line) => line.id === 'archive')?.tone).toBe('danger')
  })

  // owr-b-22b (B2: a flag only while true; the base lead): "Two-factor off" is the user's flag (yellow); two-factor on is the normal
  // state — no chip, the Profile facts say it.
  it('user: owr-b-22b — "Two-factor off" a yellow flag only while off; on: the pill alone, the Profile facts say "on"', () => {
    const base = caseOf(personScreen, 'thread-closed') as { kind: 'user'; model: { user: { status: string; mfaEnabled: boolean } } }
    expect(base.model.user.status).toBe('ACTIVE')
    const as = (mfaEnabled: boolean): Screen => ({ ...personScreen, cases: [{ id: 'mfa', label: 'mfa', model: { ...base, model: { ...base.model, user: { ...base.model.user, mfaEnabled } } } }] }) as unknown as Screen
    const off = chipsOf(bandOf(draw(as(false), 'mfa').html))
    expect(chipClassesOf(off)).toHaveLength(2)
    expect(off).toMatch(/class="nds-tag warning[^"]*fw-band-chip is-yellow/)
    expect(textOf(off)).toContain('Two-factor off')
    const onHtml = draw(as(true), 'mfa').html
    const on = chipsOf(bandOf(onHtml))
    expect(chipClassesOf(on)).toHaveLength(1)
    expect(textOf(on)).not.toMatch(/Two-factor/)
    expect(source('./users/record/view/UserRecordView.tsx')).not.toContain("'user.mfaOn'")
  })

  it('user: the e-mail is the plain words; worker: Reset PIN in the ⋯, the lock a chip', () => {
    expect(typeof draw(personScreen, 'thread-closed').band.ref).toBe('string')
    expect(draw(personScreen, 'worker-thread-closed').lines).toEqual(['pin'])
    expect(chipsOf(bandOf(draw(personScreen, 'worker-locked').html))).toMatch(/class="nds-tag warning/)
  })
})

describe('owr-b-6a — the connection: ONE main (Resume while paused, else Test); Reconnect and Pause in the ⋯', () => {
  const recordOf = (id: string): ConnectionRecordModel => (caseOf(connectionsScreen, id) as { model: ConnectionRecordModel }).model
  /** The bare page with the connection test the office gives it, in the shell's band slot (owr-b-21: no Print in it). */
  function page(id: string): { html: string; band: RecordBand } {
    seen.frames.length = 0
    const model = recordOf(id)
    const account = model.account!
    const tester = { model: { account: { id: account.id, status: account.status, mode: account.mode, provider: account.provider }, canManage: true, open: false, running: null, answer: null, problem: null }, actions: {} }
    const html = render(createElement(BandSlotContext.Provider, { value: PRINT }, createElement(ConnectionRecordView, { model, tester })))
    return { html, band: seen.frames.at(-1)!.band }
  }

  // owr-b-22b (B4, B5; brief owr-b-22): the long service name gives its provider (the part in brackets) to the plain line, so the title
  // stays on one line on a phone: "File storage" · "Cloudflare R2 · <label> · <company>".
  it('owr-b-22b: the title is the service\'s words; the provider in brackets leads the plain line', () => {
    expect(providerNameParts('File storage (Cloudflare R2)')).toEqual({ title: 'File storage', sub: 'Cloudflare R2' })
    expect(providerNameParts('Archivio file (Cloudflare R2)')).toEqual({ title: 'Archivio file', sub: 'Cloudflare R2' })
    expect(providerNameParts('Antivirus')).toEqual({ title: 'Antivirus', sub: null })
    for (const lang of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${lang}/admin-connections.json`, import.meta.url), 'utf8')) as { conn: { provider: Record<string, { name: string }> } }
      for (const [provider, entry] of Object.entries(words.conn.provider)) expect(providerNameParts(entry.name).sub, `${lang} ${provider}`).not.toBeNull()
    }
    const { band, html } = page('record-dock')
    const account = recordOf('record-dock').account!
    expect(typeof band.title).toBe('string')
    expect(String(band.title)).not.toMatch(/[()]/)
    expect(String(band.ref)).toMatch(/^[^·]+ · /)
    expect(String(band.ref)).toContain(account.label)
    expect(textOf(bandOf(html))).not.toMatch(/\(Cloudflare R2\)|\(Amazon SES\)|\(SDI\)/)
    expect(chipClassesOf(chipsOf(bandOf(html))).length).toBeLessThanOrEqual(2) // the state pill + the mode
  })

  it('active: Test is the main (the test part\'s own button); Reconnect, then Pause (danger); owr-b-21: no Print, no Keyboard line', () => {
    const { html, band } = page('record-dock')
    const bandHtml = bandOf(html)
    expect(mainOf(bandHtml)).toMatch(/^Test/)
    const lines = linesOf(bandHtml)
    expect(lines).toContain('reconnect')
    if (lines.includes('pause')) {
      expect(lines.indexOf('pause')).toBeGreaterThan(lines.indexOf('reconnect'))
      expect(band.more?.find((line) => line.id === 'pause')?.tone).toBe('danger')
    }
    expect(lines.filter((line) => line === 'print' || line === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    expect(bandHtml).not.toContain('fw-aih-test') // the header's two-button part is no longer in the band
  })

  it('paused: Resume is the main; Test is the TOP line of the ⋯, Reconnect after it; no Pause', () => {
    const paused = recordOf('record-paused')
    expect(paused.account?.status).toBe('PAUSED')
    const { html } = page('record-paused')
    expect(mainOf(bandOf(html))).toMatch(/^Resume/)
    const lines = linesOf(bandOf(html))
    expect(lines.slice(0, 2)).toEqual(['test', 'reconnect'])
    expect(lines).not.toContain('pause')
  })

  // Moved from connections.vitest.test.ts (same words): Pause left the band's buttons for the ⋯ — held there with the right it needs.
  it('a reader: Pause is a held ⋯ line (danger) with the right it needs in words', () => {
    const line = draw(connectionsScreen, 'record-viewer').band.more?.find((item) => item.id === 'pause')
    expect(line?.disabled).toBe(true)
    expect(line?.tone).toBe('danger')
    expect(line?.description).toContain('Needs the right: Pause and resume outside services')
  })

  it('a design case without the test (no tester): Test held in words stays the main; no Reconnect line', () => {
    const { lines, html } = draw(connectionsScreen, 'record-dock')
    expect(mainOf(bandOf(html))).toMatch(/Test connection/)
    expect(lines).not.toContain('reconnect')
  })

  // owr-b-28 (28.1; look B-18; prototype v2.css:97 `.band .acts .btn.primary`): the ONE main is the primary — Test (the test part's
  // `place="band"` button, or held in words without the tester) and Resume; the Overview card's Test (`place="card"`) stays plain.
  it('owr-b-28: the main is the primary — Test with the tester, Test held without it, Resume; the Overview card keeps its plain Test', () => {
    expect(mainControlOf(bandOf(page('record-dock').html))).toContain('class="nds-btn primary sm"')
    expect(mainControlOf(bandOf(page('record-paused').html))).toContain('class="nds-btn primary sm"')
    expect(mainControlOf(bandOf(draw(connectionsScreen, 'record-dock').html))).toContain('class="nds-btn primary sm"')
    expect(source('./connections/record/view/ConnectionRecordView.tsx')).toContain('<ConnectionTest model={tester.model} actions={tester.actions} place="band" />')
    expect(source('./connections/record/ConnectionRecord.tsx')).toContain('<ConnectionTest model={tester.model} actions={tester.actions} place="card" />')
    expect(source('./connections/errors/view/ConnectionTest.tsx')).toContain("variant={place === 'band' ? 'primary' : undefined}")
  })

  it('the container hands the band the tester, and the answer window is mounted once beside the frame', () => {
    expect(source('./connections/record/ConnectionRecord.tsx')).toContain('tester={tester.model ? { model: tester.model, actions: tester.actions } : undefined')
    expect(source('./connections/record/view/ConnectionRecordView.tsx')).toContain('<ConnectionTestAnswer model={tester.model} actions={tester.actions} />')
    expect(source('./connections/errors/view/ConnectionTest.tsx')).toContain('export function connectionTestLines(')
  })
})

describe('owr-b-28 — the ONE main is the primary (look B-18; prototype v2.css:97 `.band .acts .btn.primary`)', () => {
  it('company: New site · device: New code — each drawn as the primary button (was a plain 30 px button)', () => {
    const company = draw(companiesScreen, 'record-thread').html
    expect(mainOf(bandOf(company))).toMatch(/New site/)
    expect(mainControlOf(bandOf(company))).toContain('class="nds-btn primary sm"')
    const device = draw(devicesScreen, 'device-thread').html
    expect(mainOf(bandOf(device))).toMatch(/\S/)
    expect(mainControlOf(bandOf(device))).toContain('class="nds-btn primary sm"')
  })
})
