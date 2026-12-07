import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { renderView, textOf } from '../../../lib/record-thread/parts/testing'
import { applyCount } from './api'
import { countProblem, softLockedOf } from './model'
import { designScreen as recordScreen } from './record/fixtures'

/**
 * gh-s4 (glitch hunt SK-4): a count whose snapshot lies in a month the books soft-locked (a 31 December inventory applied in
 * January) could not be applied from the app: the web never sent `periodLockOverride`, and said "Someone changed it meanwhile"
 * on every try. Now the Apply window asks why it goes in anyway and sends it; a month closed for good is said as such.
 */

// The DS Modal draws only after it mounts in a browser: here a plain section, so the window's words are read on the server too.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

const soft = new ApiError('conflict', 409, 'conflict', 'x', null, [
  { path: 'period/SOFT_LOCKED', message: 'Inside a soft-locked month: send it again with an override reason (periodLockOverride.reason), or have the soft lock lifted.' },
  { path: 'body/lines/0/occurredAt', message: 'Dated inside a soft-locked month.' },
])
const hard = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'body/lines/0/occurredAt', message: 'Dated inside a month closed for good.' }])
const draw = (id: string, locale: 'en' | 'it' = 'en') => renderView(recordScreen.view as ComponentType<{ model: unknown }>, recordScreen.cases.find((item) => item.id === id)!.model, locale)

describe('gh-s4 — applying a count in a locked month', () => {
  it('says a soft lock and a month closed for good in their own words, never "someone changed it"', () => {
    expect(softLockedOf(soft)).toBe(true)
    expect(softLockedOf(hard)).toBe(false)
    expect(countProblem(soft)).toEqual({ key: 'stock:problem.softLocked' })
    expect(countProblem(hard)).toEqual({ key: 'stock:problem.hardLocked' })
    expect(countProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'version', message: 'x' }])).key).toBe('stock:problem.changed')
  })

  it('sends the reason as periodLockOverride once asked, and nothing more before', async () => {
    const bodies: unknown[] = []
    const api = { post: vi.fn(async (_path: string, options: { body: unknown }) => (bodies.push(options.body), { count: {}, moves: [] })) } as unknown as ApiClient
    await applyCount(api, { id: 'c1', version: 4 })
    await applyCount(api, { id: 'c1', version: 4 }, 'The walk was on the last day.')
    expect(bodies).toEqual([{ version: 4 }, { version: 4, periodLockOverride: { reason: 'The walk was on the last day.' } }])
  })

  it('the window asks why it goes into the soft-locked month, and Apply waits for it (en + it)', () => {
    const html = draw('dialog-apply-locked')
    const text = textOf(html)
    expect(text).toContain('Why it goes into the soft-locked month')
    expect(text).toContain('soft-locked: say why it goes in anyway, then apply again. Nothing changed.')
    expect(html).toContain('Write the reason first (at least 3 characters).')
    expect(textOf(draw('dialog-apply'))).not.toContain('Why it goes into the soft-locked month')
    expect(textOf(draw('dialog-apply-locked', 'it'))).toContain('Perché entra nel mese bloccato in modo provvisorio')
  })
})
