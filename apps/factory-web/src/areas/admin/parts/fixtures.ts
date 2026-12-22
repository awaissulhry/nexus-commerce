import { PARTS, type Part } from '@nexus/factory-domain/org/parts'
import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import type { PartFact } from './api'
import { NS, PartsWindowView, type PartsModel } from './view/PartsWindowView'

/** "Parts we use" with made-up answers. */

const OTTO = { id: '0190f0e2-3333-7000-8000-000000000001', name: 'Otto Demo' }
const IN_USE: ReadonlySet<Part> = new Set(['chains', 'samples', 'riders', 'clock'])
const CHOSEN: Partial<Record<Part, boolean>> = { clock: false, outsideWork: true }
export const demoParts = (inUse: ReadonlySet<Part> = IN_USE, chosen: Partial<Record<Part, boolean>> = CHOSEN): PartFact[] =>
  PARTS.map((part) => {
    const choice = chosen[part] ?? null
    return { part, on: choice ?? inUse.has(part), inUse: inUse.has(part), chosen: choice, version: choice === null ? 0 : 1, changedAt: choice === null ? null : '2026-12-22T09:00:00.000Z', changedBy: choice === null ? null : OTTO }
  })
const base: PartsModel = { state: 'ready', company: null, parts: demoParts(), mayChange: true, busy: null, problem: null }

function Design({ model }: { model: PartsModel }) {
  return createElement(WithMessages, { namespaces: [NS] }, createElement(PartsWindowView, { model }))
}

export const designScreen = defineDesignScreen<PartsModel>({
  screen: 'SCR-165-parts',
  title: 'Settings › Parts we use',
  view: Design,
  part: true,
  cases: [
    { id: 'parts', label: 'A factory that works; one part was just switched off', model: { ...base, undo: 'clock' }, note: 'On by its records, or by a choice; each says why. The switch is saved at once and has its Undo.' },
    { id: 'parts-new', label: 'A new company', model: { ...base, company: 'Seed B', parts: demoParts(new Set(), {}) } },
    { id: 'parts-look', label: 'May look, not change', model: { ...base, mayChange: false } },
    { id: 'parts-loading', label: 'Being read', model: { ...base, state: 'loading', parts: [] } },
    { id: 'parts-failed', label: 'Could not be read', model: { ...base, state: 'failed', parts: [] } },
  ],
})
