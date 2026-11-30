import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, bandRule, chipsOf, mainOf, PANEL, unflaggedOf } from '../_shared/record-frame/band-testing'
import { designScreen as jobScreen } from './jobs/record/fixtures'
import { designScreen as machineScreen } from './machines/record/fixtures'

/**
 * owr-b-6a (BASE; plan § 3 D12 "one band rule for every record", brief owr-b-6 § 1 R1–R11, § 3 rows 14–15) — the maintenance job and the
 * machine on the design band of prototype ui.js:164-168: back · the number · its type / class as plain words (`ref`) · ONE pill · the
 * chips (each the design's flag in its tone, the shared chipClassOf; the machine's state a chip on the job, R3) · ONE main · ONE ⋯ after it (the shell's Print
 * INSIDE it, the frame's Keyboard line). No Chat of its own (each names its record: with the office chat panel no Chat in the band), no
 * picture, no People, no Live word; every state before the read draws the same design band.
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
/** A design case drawn as the office draws it; the band the page handed the frame and the ids of its ⋯ lines, in order. */
function draw(screen: Screen, id: string, options: { panel?: boolean } = {}): { html: string; frame: RecordFrameProps; band: RecordBand; lines: string[] } {
  seen.frames.length = 0
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  let node: ReactNode = createElement(screen.view as ComponentType<{ model: unknown }>, { model: found.model })
  if (options.panel) node = createElement(ChatPanelContext.Provider, { value: PANEL }, node)
  const html = render(node)
  const frame = seen.frames.at(-1)!
  return { html, frame, band: frame.band, lines: (frame.band.more ?? []).filter((line) => !line.separator).map((line) => line.id) }
}
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

const PAGES = [
  { page: 'job', screen: jobScreen, ready: 'thread-docked', noThread: 'thread-no-right', preRead: ['loading', 'not-found', 'error', 'sales'], type: 'MaintenanceJob' },
  { page: 'machine', screen: machineScreen, ready: 'thread-docked', noThread: 'thread-no-right', preRead: ['loading', 'not-found', 'error', 'sales'], type: 'Machine' },
] as const

describe('owr-b-6a — the job and the machine: the design band and its rule', () => {
  for (const row of PAGES) {
    it(`${row.page}: the design band · ONE pill · ONE main · ONE ⋯ after it · no Live part · no button in a chip`, () => {
      const { html } = draw(row.screen, row.ready)
      const rule = bandRule(html)
      expect(rule.design, row.page).toBe(true)
      expect(html, row.page).not.toContain('fw-rcf-hdr')
      expect(rule.pills, row.page).toBe(1)
      expect(rule.mains, row.page).toBeLessThanOrEqual(1)
      expect(rule.menus, row.page).toBe(1)
      expect(rule.menuAfterMain, row.page).toBe(true)
      expect(rule.live, row.page).toBe(false)
      expect(chipsOf(bandOf(html)), row.page).not.toContain('<button')
      expect(unflaggedOf(chipsOf(bandOf(html))), row.page).toEqual([]) // the status and every chip: `fw-band-chip is-<tone>`
      expect(chipsOf(bandOf(html)), row.page).toContain('fw-band-chip is-')
    })

    it(`${row.page}: the band object — design; the number alone as the title, its kind the plain words; no chatInBand, picture, People`, () => {
      const { band } = draw(row.screen, row.ready)
      expect(band.design, row.page).toBe(true)
      expect(typeof band.title, row.page).toBe('string')
      expect(String(band.title), row.page).not.toContain(' · ')
      expect(band.ref, row.page).toBeTruthy()
      expect(band.chatInBand, row.page).toBeUndefined()
      expect(band.picture, row.page).toBeUndefined()
      expect(band.people, row.page).toBeUndefined()
    })

    it(`${row.page}: every state before the read draws the same design band`, () => {
      for (const id of row.preRead) {
        const { html, band } = draw(row.screen, id)
        expect(band.design, `${row.page} ${id}`).toBe(true)
        expect(bandOf(html), `${row.page} ${id}`).toContain('class="fw-rcf-dband')
      }
    })

    it(`${row.page}: names its record (${row.type}) only with its conversation; with the office chat panel no Chat in its band`, () => {
      expect(draw(row.screen, row.ready).frame.record, row.page).toEqual({ type: row.type, id: expect.any(String) })
      expect(draw(row.screen, row.noThread).frame.record, row.page).toBeUndefined()
      const band = bandOf(draw(row.screen, row.ready, { panel: true }).html)
      expect(band, row.page).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
      expect(textOf(band), row.page).not.toMatch(/\bChat\b|\bThread\b/)
    })
  }
})

describe('owr-b-6a — each plant record: its parts and where the old band parts went', () => {
  it('job: the job pill is the ONE pill; the machine\'s state is a chip (a Tag of the same tone and words); the next move the main', () => {
    const { html, lines } = draw(jobScreen, 'problem-repeat')
    expect(bandRule(html).pills).toBe(1)
    expect(source('./jobs/record/view/JobRecordView.tsx')).toContain('<MachinePill status={job.machine.status} locked={job.machine.locked} chip />')
    expect(source('./_shared/parts.tsx')).toMatch(/chip \? \(\s*<Tag tone=\{MACHINE_TONE\[status\]\} className=\{chipClassOf\(MACHINE_TONE\[status\]\)\}>/)
    // The other moves, the sheet, the machine, its jobs, Copy, Cancel: today's lines in today's order (the frame adds Print, Keyboard).
    const at = ['sheet', 'machine', 'machineJobs', 'copy'].map((id) => lines.indexOf(id))
    expect(at.every((index) => index >= 0), lines.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('machine: Report a problem is the ONE main; New job is the TOP line of the ⋯ (held in words without the right), the tag after it', () => {
    const { html, lines } = draw(machineScreen, 'overview')
    expect(mainOf(bandOf(html))).toMatch(/Report a problem/)
    expect(lines.slice(0, 2)).toEqual(['newJob', 'tag'])
    expect(bandOf(html)).not.toContain('fw-pl-actions')
    const held = draw(machineScreen, 'supervisor')
    const line = held.band.more?.find((item) => item.id === 'newJob')
    if (line && line.disabled) expect(line.description).toBeTruthy()
    // A retired machine: no main, no New job.
    const retired = draw(machineScreen, 'retired')
    expect(bandRule(retired.html).mains).toBe(0)
    expect(retired.lines).not.toContain('newJob')
  })

  it('the pins that hold: the job\'s merged tabs and the machine\'s Overview & tag bodies are untouched', () => {
    expect(source('./jobs/record/view/JobRecordView.tsx')).toMatch(/<ProblemTab [^>]*\/>\s*<PhotosTab /)
    expect(source('./machines/record/view/MachineRecordView.tsx')).toMatch(/<Overview model=\{model\}[^>]*\/>\s*\{depth && \(\s*<TagTab/)
  })
})
