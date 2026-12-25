import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/production-chains.json'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { Chain } from './api'
import { CHAINS_NAMESPACE, cellFull, cellOf, cellShare, chainFacts, stepShare } from './model'
import { ChainsView } from './view/ChainsView'

const chain: Chain = {
  line: { id: 'line-1', code: 'L1', name: 'Chain 1' },
  steps: [
    { operationId: 'op-cut', name: 'Cutting', nameI18n: {}, department: null, waiting: 0, done: 48, slowest: false },
    { operationId: 'op-sew', name: 'Stitching', nameI18n: {}, department: null, waiting: 24, done: 24, slowest: true },
  ],
  lots: [{ workOrderSizeId: 'size-m', model: 'Hoodie Example', size: 'M', quantity: 48, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 48, waiting: 0 }, { operationId: 'op-sew', done: 24, waiting: 24 }] }],
}

describe('owb-fl9 — Chains (office)', () => {
  // owr-s5-17 (look row W-8 (3)): the slowest step is said in its column head only (the server's mark, a word with the count); the
  // card's "Slowest step: …" line went (the prototype has none) — its words with it.
  it('marks the slowest step with its word in its head, never colour alone; no "Slowest step" line', () => {
    expect(chain.steps.filter((step) => step.slowest).map((step) => step.operationId)).toEqual(['op-sew'])
    expect(en.chain.slowWord_other.replace('{count}', '24')).toBe('Slowest · 24 wait')
    expect(Object.keys(en.chain).filter((key) => key.startsWith('slowest'))).toEqual([])
  })

  it('reads each lot at each step: done, waiting, full and its share', () => {
    const lot = chain.lots[0]!
    expect(cellOf(lot, 'op-sew')).toEqual({ done: 24, waiting: 24 })
    expect(cellOf(lot, 'op-unknown')).toEqual({ done: 0, waiting: 0 })
    expect(cellFull(lot, 48)).toBe(true)
    expect(cellFull({ ...lot, quantity: undefined }, 48)).toBe(false)
    expect(cellShare(lot, 24)).toBe(50)
  })

  it('owb-fl-lm3b: the head card says all pieces, the models, the size lots and one bundle; a bar a step', () => {
    expect(chainFacts(chain)).toEqual({ pieces: 48, models: 1, lots: 1, bundle: 12 })
    expect(chainFacts({ lots: [] })).toEqual({ pieces: 0, models: 0, lots: 0, bundle: null })
    expect(stepShare(chain.steps[1]!, 48)).toBe(50)
    expect(stepShare(chain.steps[1]!, 0)).toBe(0)
    expect(en.chain.matrix).toBe('Every model and size, at every step')
  })

  it('owb-fl-lm10 row 30: the page loads the department tones, and a column head names the STEP, never its department', () => {
    const quality = { id: 'dept-5', number: 5, name: 'Quality control', shortName: 'Quality', nameI18n: null, tone: 'violet', icon: 'shield' }
    const withDept: Chain = { ...chain, steps: [{ ...chain.steps[1]!, name: 'Final inspection', department: quality }] }
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [CHAINS_NAMESPACE]) }, createElement(ChainsView, { model: { lines: [{ id: 'line-1', code: 'L1', name: 'Chain 1' }], lineId: 'line-1', chain: withDept, state: 'ready', problem: null }, onLine: () => undefined, onRetry: () => undefined })))
    const head = html.slice(html.indexOf('fw-chains-stepname'), html.indexOf('fw-chains-total'))
    expect(head).toContain('Final inspection')
    expect(head).not.toContain('Quality')
    expect(html).toContain('fw-dept-tone-violet')
    const view = readFileSync(new URL('./view/ChainsView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("import '../../../../lib/department/department.css'")
    expect(view).toContain("import '../../../../lib/dept-solid/dept-solid.css'")
  })
})
