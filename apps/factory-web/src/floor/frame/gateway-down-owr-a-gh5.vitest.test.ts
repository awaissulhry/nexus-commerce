import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { apiErrorFrom, networkError } from '../../lib/api/errors'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { onlineFirst } from '../queue/online-first'
import { gatewayDown, taskProblemOf } from '../tasks/shared/task-api'
import { signedInFrame } from './fixtures'
import { FloorFrameView } from './view/FloorFrameView'

/**
 * owr-a-gh5 (glitch hunt 2026-12-07, rows A10, A11) — no answer from the office counts as no network on the floor:
 *   A11  this web's proxy with the API down (502 api_unreachable) or a gateway's own page (the tunnel's 502 / 524 / 530) is `offline`,
 *        so an online-first act is KEPT on the phone; the API's own 5xx (JSON, a code) stays `unavailable`
 *   A10  the foot's "No network" line shows when the browser says online but the queue's last send got no answer
 */

describe('A11 — a gateway answer is no network', () => {
  it('network, api_unreachable and a gateway page (http_5xx) are offline; the API\'s own answers are not', () => {
    expect(taskProblemOf(networkError(new Error('down')))).toEqual({ kind: 'offline' })
    expect(taskProblemOf(apiErrorFrom(502, { error: { code: 'api_unreachable', message: 'The factory API could not be reached.' } }))).toEqual({ kind: 'offline' })
    for (const status of [502, 503, 504, 524, 530]) expect(taskProblemOf(apiErrorFrom(status, '<html>gateway</html>')), String(status)).toEqual({ kind: 'offline' })
    expect(taskProblemOf(apiErrorFrom(503, { error: { code: 'not_ready', message: 'Try again in a moment.' } }))).toEqual({ kind: 'unavailable' })
    expect(taskProblemOf(apiErrorFrom(500, { error: { code: 'internal_error', message: 'Something went wrong.' } }))).toEqual({ kind: 'unavailable' })
    expect(gatewayDown('http_404')).toBe(false)
  })

  it('an online-first act whose try met the tunnel\'s 530 is kept on the phone under the try\'s id', async () => {
    const kept: { kind: string; id: string | undefined }[] = []
    const queue = { enqueue: async (kind: string, _payload: unknown, id?: string) => (kept.push({ kind, id }), { clientEventId: id ?? 'new' }) }
    let tried = ''
    const answer = await onlineFirst(queue as never, {
      online: true,
      kind: 'production.scan.start',
      payload: { code: 'BN-7K-000123-M' },
      attempt: async (clientEventId) => ((tried = clientEventId), { ok: false as const, problem: taskProblemOf(apiErrorFrom(530, '<html>1033</html>')) }),
    })
    expect(answer.kept).not.toBeNull()
    expect(kept).toEqual([{ kind: 'production.scan.start', id: tried }])
  })
})

describe('A10 — the foot line when the office is out of reach', () => {
  const draw = (frame: Parameters<typeof FloorFrameView>[0]['frame']) =>
    renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-offline']) }, createElement(FloorFrameView, { frame }, 'job')))
  const LINE = 'No network. Your work is saved on this tablet.' // pin moved (fix round 21 Dec, FR-4 R3 #11): the design frame is a station tablet

  it('online and reachable: no line; offline: the line; online but unreachable: the line too', () => {
    expect(draw({ ...signedInFrame('tile.baskets'), online: true, pending: 2 })).not.toContain(LINE)
    expect(draw({ ...signedInFrame('tile.baskets'), online: false, pending: 2 })).toContain(LINE)
    expect(draw({ ...signedInFrame('tile.baskets'), online: true, unreachable: true, pending: 2 })).toContain(LINE)
  })
})
