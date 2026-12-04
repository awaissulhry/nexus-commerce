import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createScopedTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../routes'
import { floorOverrideReason } from '../shared/view/FloorDoItAnyway'
import { receiveTrolleyAnyway, trolleyOrKeep } from './api'
import { designScreen } from './fixtures'
import { receiveAnywayOf, receiveAnywayWords } from './receive-anyway'
import { FabricCutView, type FabricCutViewModel, type FabricStep } from './view/FabricCutView'

/**
 * owr-s5-ov-c3b-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C63; build/notes/owr-s5-ov-c3b-web-design.md, main's yes of
 * 2026-12-04) — "Receive here": a team leader at another line's tablet meets the kit's 409 `override/OTHER_LINE` on a trolley's receipt;
 * BASE's floor "Do it anyway…" opens in the screen's words (the trolley's line named) and Receive here sends the SAME receipt (trolley,
 * missing) under the SAME key with the reason, online only; the office re-routes the trolley to this line. A worker reads today's refusal.
 * Made-up data. (No DOM here: the "click" is the window's own reason rule — floorOverrideReason — then the one send.)
 */

// The DS Modal draws into a portal once hydrated (nothing in a server render): here an open window draws its title and body in place.
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const SERVER = 'Trolley T-5 goes to line L2; this tablet is at line L1. Receive it here? It moves to line L1.'
const stop = (path: string) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path, message: SERVER }])

const base = designScreen.cases.find((entry) => entry.id === 'line-receive')!.model as FabricCutViewModel
const trolleyOf = (model: FabricCutViewModel) => (model.step as Extract<FabricStep, { kind: 'trolley' }>).trolley!
const ANSWER = { trolley: { ...trolleyOf(base), status: 'RECEIVED', line: { ...trolleyOf(base).line, code: 'L1' } }, differences: null, replayed: false }

/** The office as the tablet meets it: each answer in turn (an error is thrown), every request kept. */
function office(...answers: unknown[]) {
  const sent: { path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const api = {
    get: async () => ({}),
    request: async (_method: string, path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
      sent.push({ path, body: options.body, key: options.idempotencyKey })
      const answer = answers.shift()
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as ApiClient
  return { api, sent }
}
const kept: { kind: string; payload: unknown; id: string }[] = []
const queue = { enqueue: async (kind: string, payload: unknown, id: string) => (kept.push({ kind, payload, id }), { clientEventId: id }) } as never

describe('owr-s5-ov-c3b-web (C63) — which refusal opens "Receive here"', () => {
  it('the team leader\'s override/OTHER_LINE opens it; a worker\'s refusal, a hard stop or another code do not', async () => {
    const body = { trolley: 'T-5', missing: ['BN-DEMO-613'] }
    const lead = await trolleyOrKeep(office(stop('override/OTHER_LINE')).api, queue, true, 'dev-1', { kind: 'production.trolley.receive', body }, 'evt-recv-0001')
    expect(lead.kept).toBeNull()
    const problem = lead.answer!.ok ? null : lead.answer!.problem
    expect(receiveAnywayOf(problem!)?.map((warning) => warning.code)).toEqual(['OTHER_LINE'])
    for (const path of ['refusal/OTHER_LINE', 'check/OTHER_LINE', 'override/TROLLEY_NOT_SENT']) {
      const other = await trolleyOrKeep(office(stop(path)).api, queue, true, 'dev-1', { kind: 'production.trolley.receive', body }, 'evt-recv-0002')
      expect(receiveAnywayOf(other.answer!.ok ? { kind: 'unavailable' } : other.answer!.problem), path).toBeNull()
    }
    expect(kept).toEqual([])
  })

  it('says the warning in the screen\'s words with the trolley\'s line (en, it) — never the office\'s English', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createScopedTranslator(locale, messagesFor(locale, ['floor-fabriccut']), 'floor-fabriccut')
      const [line] = receiveAnywayWords([{ code: 'OTHER_LINE', words: SERVER }], 'L2', t)
      expect(line!.words).toBe(t('anyway.OTHER_LINE', { line: 'L2' }))
      expect(line!.words).toContain('L2')
      expect(line!.words).not.toBe(SERVER)
      expect(CATALOGUE[locale]['floor-fabriccut']!['anyway.receiveHere']).toBeTruthy()
    }
  })
})

describe('owr-s5-ov-c3b-web (C63) — the same receipt again with the reason', () => {
  it('the receipt goes under the screen\'s id; Receive here sends the SAME body + override under the SAME key, never queued', async () => {
    const body = { trolley: 'T-5', missing: ['BN-DEMO-613'] }
    const { api, sent } = office(stop('override/OTHER_LINE'), ANSWER)
    await trolleyOrKeep(api, queue, true, 'dev-1', { kind: 'production.trolley.receive', body }, 'evt-recv-0003')
    const override = { reason: floorOverrideReason('COVERING_LINE', '')!, codes: ['OTHER_LINE'] }
    const again = await receiveTrolleyAnyway(api, 'dev-1', body, 'evt-recv-0003', override)
    expect(again.ok).toBe(true)
    expect(sent).toEqual([
      { path: '/production/trolleys/receive', body, key: 'dev-1.evt-recv-0003' },
      { path: '/production/trolleys/receive', body: { ...body, override }, key: 'dev-1.evt-recv-0003' },
    ])
    expect(kept).toEqual([])
  })

  it('a reason TYPED under Other, then Receive here, carries the typed words', async () => {
    const { api, sent } = office(ANSWER)
    expect(floorOverrideReason('OTHER', '')).toBeNull()
    const reason = floorOverrideReason('OTHER', 'Line 2 is down: we sew it here')!
    await receiveTrolleyAnyway(api, 'dev-1', { trolley: 'T-5' }, 'evt-recv-0004', { reason, codes: ['OTHER_LINE'] })
    expect((sent[0]!.body.override as { reason: string }).reason).toContain('Line 2 is down: we sew it here')
  })

  it('the screen: online only; Cancel / Back drop it and send nothing; the window closes FIRST, then today\'s tail; scans wait', () => {
    const screen = readFileSync(new URL('./FabricCut.tsx', import.meta.url), 'utf8')
    expect(screen).toContain("const warnings = move.kind === 'production.trolley.receive' && clientEventId ? receiveAnywayOf(sent.answer.problem) : null")
    expect(screen).toContain("case 'receiveAnywayClose':\n        return now.kind === 'trolley' && now.anyway?.busy ? undefined : dropHeldReceive()")
    expect(screen).toContain('if (now.anyway) return dropHeldReceive()')
    expect(screen).toContain('if (!online) {\n        heldReceive.current = null')
    const resend = screen.slice(screen.indexOf('const receiveAnyway'), screen.indexOf('const dropHeldReceive'))
    expect(resend).toContain('const answer = await receiveTrolleyAnyway(api, deviceId, held.body, held.clientEventId, override)')
    expect(resend.indexOf('setStep({ ...now, anyway: null, busy: false })')).toBeLessThan(resend.indexOf('return held.after(answer.value.trolley)'))
    expect(screen).toContain("// owr-s5-ov-c3b-web (C63): while \"Receive here\" is open a scan does nothing.\n        if (now.anyway) return")
  })

  it('draws the window over the receipt — the line named in the screen\'s words, Receive here its act (en, it)', () => {
    const open: FabricCutViewModel = { ...base, step: { ...(base.step as Extract<FabricStep, { kind: 'trolley' }>), anyway: { warnings: [{ code: 'OTHER_LINE', words: SERVER }] } } }
    const draw = (model: FabricCutViewModel, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, createElement(FabricCutView, { model }))).replace(/&#x27;/g, "'")
    const en = draw(open)
    expect(en).toContain('data-window="open"')
    expect(en).toContain(`This trolley goes to line ${trolleyOf(base).line.code}. Received here, it moves to this line.`)
    expect(en).toContain('Receive here')
    expect(en).not.toContain(SERVER)
    expect(draw(open, 'it')).toContain('Ricevi qui')
    expect(draw(base)).not.toContain('data-window="open"')
  })
})
