import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../lib/api/client'
import { apiErrorFrom, networkError } from '../lib/api/errors'
import { fetchOwnClock } from './tasks/clock/api'
import { LineDisplay } from './display/LineDisplay'

/**
 * owr-a-gh-409 (glitch hunt SW-CLOCK409, SW-BOARDDISPLAY409): two floor pages read on a plain open what the API was bound to
 * refuse with a 409. The clock of a site that does not clock asks the gate first and never reads the person; the line board's
 * page on a device that is no line board reads nothing while the floor app sends it Home.
 */

const state = vi.hoisted(() => ({ device: null as unknown, boardReads: 0, models: [] as unknown[] }))

vi.mock('./FloorApp', () => ({ useFloor: () => ({ device: state.device, api: {}, reload: async () => undefined }) }))
vi.mock('../lib/line-board/use-line-board', () => ({
  useBoardRotation: () => ({ view: 0, paused: false, step: () => undefined, togglePause: () => undefined }),
  useLineBoard: () => {
    state.boardReads += 1
    return { board: null, problem: null, staleSince: null, refresh: () => undefined }
  },
}))
vi.mock('../lib/line-board/view/LineBoardView', () => ({
  LineBoardView: ({ model }: { model: unknown }) => {
    state.models.push(model)
    return null
  },
}))

const CLOCK = {
  person: { workerId: 'w', employeeId: 'e', name: 'Ada Demo' },
  state: 'OUT',
  inSince: null,
  breakSince: null,
  forgottenSince: null,
  minutes: { worked: 0, present: 0, breaks: 0 },
  shift: null,
  breaks: { mode: 'CLOCKED', next: null, due: null },
  autoClockOutAt: null,
  actions: ['IN'],
  next: 'IN',
  events: [],
  serverTime: '2026-12-08T07:00:00.000Z',
}

/** A fake office: the gate's answer (or its failure); the person's read answers the clock. Every path asked is noted. */
function office(gate: { open: boolean } | Error) {
  const asked: string[] = []
  const api = {
    get: async (path: string) => {
      asked.push(path)
      if (path === '/people/clock/tablet') {
        if (gate instanceof Error) throw gate
        return gate
      }
      if (path === '/people/clock/floor') return { clock: CLOCK }
      throw new Error(`not asked here: ${path}`)
    },
  } as unknown as ApiClient
  return { api, asked }
}

describe('SW-CLOCK409: the signed-in clock asks whether the site clocks before it reads the person', () => {
  it('a site that does not clock is closed, and the person is never read (no 409 gate/ATTENDANCE)', async () => {
    const { api, asked } = office({ open: false })
    expect(await fetchOwnClock(api)).toEqual({ ok: false, problem: { kind: 'closed' } })
    expect(asked).toEqual(['/people/clock/tablet'])
  })

  it('a site that clocks reads the person\'s time today', async () => {
    const { api, asked } = office({ open: true })
    const answer = await fetchOwnClock(api)
    expect(answer.ok && answer.value.person.name).toBe('Ada Demo')
    expect(asked).toEqual(['/people/clock/tablet', '/people/clock/floor'])
  })

  it('no answer about the gate: the person\'s read decides, as before (offline, refused, closed)', async () => {
    for (const failure of [networkError(new TypeError('network')), apiErrorFrom(429, { error: { code: 'rate_limited', message: 'x', issues: [] } })]) {
      const { api, asked } = office(failure)
      const answer = await fetchOwnClock(api)
      expect(answer.ok).toBe(true)
      expect(asked).toEqual(['/people/clock/tablet', '/people/clock/floor'])
    }
  })
})

describe('SW-BOARDDISPLAY409: only a line board reads the line board', () => {
  beforeEach(() => {
    state.boardReads = 0
    state.models = []
  })

  it('a station tablet (or a device whose mode is not said) reads nothing and says it is no line board', () => {
    for (const device of [{ rules: { landing: 'HOME' } }, { rules: { landing: 'LINE_VIEW' } }, {}, null]) {
      state.device = device
      renderToString(createElement(LineDisplay))
    }
    expect(state.boardReads).toBe(0)
    expect(state.models).toEqual(Array(4).fill({ board: null, problem: 'notABoard', view: 0, staleSince: null }))
  })

  it('a line board reads its board', () => {
    state.device = { rules: { landing: 'LINE_BOARD' } }
    renderToString(createElement(LineDisplay))
    expect(state.boardReads).toBe(1)
    expect(state.models).toEqual([{ board: null, problem: null, view: 0, staleSince: null }])
  })
})
