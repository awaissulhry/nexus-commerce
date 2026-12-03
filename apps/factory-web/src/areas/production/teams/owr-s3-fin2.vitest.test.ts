import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { TeamsBoard } from './api'
import { BOARD, designScreen, PEOPLE } from './fixtures'
import { boardModelOf, lendDraftOf } from './model'
import { LendWindow, type LendWindowModel } from './view/LendWindow'
import { TeamsBoardView } from './view/TeamsBoardView'

/**
 * owr-s3-fin2 — the finish audit 2026-12-03 (PEOPLE-SHIP-SHELL.md) rows 15 and 18 of lane S3: a Teams board card says "on a chain" for an
 * order on a chain (prototype teams.js:61); Lend says the loan that runs ("on loan to X until D"), offers "Back to the home team now",
 * and a new loan replaces the running one (teams.js:103-109, :147-148). Made-up data (./fixtures.ts).
 */

// The DS Modal opens only in a browser (null until hydrated), so a static render is ''. Here it draws in place: its title, body and foot.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const { createElement: e } = await import('react')
  const Modal = (props: Record<string, unknown>) => {
    const { open, title, footer, children } = props as { open: boolean; title?: unknown; footer?: unknown; children?: unknown }
    if (!open) return null
    return e('div', { role: 'dialog' }, e('div', { className: 'nds-modal-h' }, title as never), e('div', { className: 'nds-modal-b' }, children as never), footer != null ? e('div', { className: 'nds-modal-f' }, footer as never) : null)
  }
  return { ...actual, Modal }
})

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const manager = designScreen.cases.find((item) => item.id === 'manager')!.model

describe('owr-s3-fin2 row 15 (teams.js:61): a card on a chain says "on a chain"', () => {
  it('a started order on a chain: "on a chain" instead of its baskets; not started stays "not started"', () => {
    const onChain: TeamsBoard = { ...BOARD, columns: BOARD.columns.map((column) => ({ ...column, orders: column.orders.map((order) => ({ ...order, onChain: true })) })) }
    const text = textOf(render(h(TeamsBoardView, { model: { ...manager, board: boardModelOf(onChain, PEOPLE) } })))
    expect(text).toContain('Brand Alpha · on a chain')
    expect(text).toContain('Brand Alpha · not started')
    expect(textOf(render(h(TeamsBoardView, { model: manager })))).not.toContain('on a chain')
    expect(CATALOGUE.it['teams-board']?.['card.onChain']).toBe('su una catena')
  })
})

describe('owr-s3-fin2 row 18 (teams.js:103-109): Lend and the loan that runs', () => {
  const model = (over: Partial<LendWindowModel> = {}): LendWindowModel => ({ open: true, draft: lendDraftOf({ employeeId: 'emp-omar', name: 'Omar Ortis' }, 'team-noor'), homeName: 'Team Noor', teams: [], today: '2026-12-03', maxDay: '2027-01-03', held: null, busy: false, problem: null, ...over })
  const draw = (over: Partial<LendWindowModel> = {}) => render(h(LendWindow, { model: model(over), actions: { onClose: () => undefined, onPick: () => undefined, onReason: () => undefined, onPress: () => undefined, onBack: () => undefined } }))

  it('the top line adds "on loan to X until D"; the foot has "Back to the home team now" before Close', () => {
    const html = draw({ running: { to: 'Team Kian', until: '05/12/2026' } })
    expect(textOf(html)).toContain('Home team: Team Noor · on loan to Team Kian until 05/12/2026')
    const foot = html.slice(html.indexOf('nds-modal-f'))
    expect(textOf(foot)).toContain('Back to the home team now')
    expect(foot.indexOf('Back to the home team now')).toBeLessThan(foot.indexOf('Close'))
  })

  it('no loan: neither', () => {
    const text = textOf(draw())
    expect(text).not.toContain('on loan to')
    expect(text).not.toContain('Back to the home team now')
  })

  it('the hook reads the loan that runs (else the next planned), sends it as `replaces`, and ends or removes it for Back', () => {
    const hook = source('./use-lend.ts')
    expect(hook).toContain("answer.loans.find((row) => row.state === 'RUNNING') ?? [...answer.loans].filter((row) => row.state === 'PLANNED')")
    expect(hook).toContain('createLoan(api, running ? { ...body, replaces: { loanId: running.id, version: running.version } } : body)')
    expect(hook).toContain("(running.state === 'RUNNING' ? endLoan(api, running.id, { version: running.version }) : removeLoan(api, running.id, { version: running.version }))")
    expect(CATALOGUE.en['teams-board']?.['lend.backDone']).toBe('{name} is back in the home team.')
  })
})
