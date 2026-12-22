import { USUAL_SCALES, usualMeasuresOf } from '@nexus/factory-domain/product/sizes/usual'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { canFor, NOW, PREFIX } from '../../library/demo'
import { failed, ready } from '../../library/model'
import { EU_SCALE, NEW_SCALE, STYLES_ON_EU } from '../fixtures'
import { ScaleRecordView, type ScaleRecordViewModel } from './view/ScaleRecordView'
// B-W2b-240: the Grade rules tab.
import { RULES } from '../depth/fixtures'

/**
 * SCR-049 a size scale — made-up data only: the EU men's scale 44–64 with chest and height per size (64 has no height
 * yet), used by four styles (its order and used codes stay), and a women's scale no style uses yet. Role cases: the
 * Owner, a product developer, quality and sales (read).
 */

const base: ScaleRecordViewModel = {
  prefix: PREFIX,
  can: canFor('owner'),
  tab: 'sizes',
  scale: { status: 'ready', value: EU_SCALE },
  styles: ready({ styles: STYLES_ON_EU, count: STYLES_ON_EU.length }),
  save: { state: 'idle', at: null },
  busy: false,
  notice: null,
  changed: null,
  refused: null,
  dialog: null,
}
const fresh: ScaleRecordViewModel = { ...base, scale: { status: 'ready', value: NEW_SCALE }, styles: ready({ styles: [], count: 0 }) }

/** The list "Fill in" makes: its sizes with their usual body measures, not looked at yet; and the same list from before they came with it. */
const usualScale = (measured: boolean) => ({
  ...NEW_SCALE,
  code: USUAL_SCALES[0]!.code,
  name: USUAL_SCALES[0]!.name,
  codes: [...USUAL_SCALES[0]!.sizes],
  usualMeasures: measured,
  sizes: USUAL_SCALES[0]!.sizes.map((code, index) => ({ ...NEW_SCALE.sizes[0]!, id: `${NEW_SCALE.sizes[0]!.id.slice(0, -2)}${String(index + 10)}`, code, seq: index + 1, bodyMeasures: measured ? { ...usualMeasuresOf(code)! } : null })),
  measureUnits: (measured ? { chest: 'cm', height: 'cm', waist: 'cm' } : {}) as typeof NEW_SCALE.measureUnits,
})

export const designScreen = defineDesignScreen<ScaleRecordViewModel>({
  screen: 'SCR-049-scale',
  title: 'Size scale',
  view: ScaleRecordView,
  cases: [
    { id: 'sizes', label: 'Sizes with body measures (Owner)', model: base, note: 'Chest and height per size, as the PPE label prints them; 64 still lacks a height (said under the table). The order stays: styles use the scale.' },
    { id: 'sizes-new', label: 'Sizes: a scale no style uses', model: fresh, note: 'The order may change (↑ ↓); no measures yet.' },
    { id: 'sizes-usual', label: 'Sizes: the usual body measures, to be looked at', model: { ...fresh, scale: { status: 'ready', value: usualScale(true) } }, note: 'What "Fill in" makes. "They are right" takes the line away (with Undo).' },
    { id: 'sizes-usual-none', label: 'Sizes: a usual list without body measures', model: { ...fresh, scale: { status: 'ready', value: usualScale(false) } }, note: 'One press writes the usual ones; a list with other sizes gets no such button.' },
    { id: 'sizes-quality', label: 'Sizes: quality (reads)', model: { ...base, can: canFor('quality') }, note: 'Edit held with its reason.' },
    { id: 'size-dialog', label: 'A size: label and measures', model: { ...base, dialog: { kind: 'size', sizeId: EU_SCALE.sizes[4]!.id } }, note: 'Code locked (in use); measures per point with min ≤ max; a point keeps the scale\'s unit.' },
    { id: 'size-dialog-free', label: 'A size of a new scale', model: { ...fresh, dialog: { kind: 'size', sizeId: NEW_SCALE.sizes[0]!.id } }, note: 'The code may change; add a measurement point (chest, waist …).' },
    { id: 'add-sizes', label: 'Add sizes', model: { ...base, dialog: { kind: 'add' } }, note: 'At the end or before a size (the order of a used scale stays otherwise).' },
    { id: 'rename', label: 'Rename', model: { ...base, dialog: { kind: 'rename' } }, note: 'The code stays once styles use the scale.' },
    { id: 'points', label: 'Measurement points', model: { ...base, tab: 'points' } },
    { id: 'points-none', label: 'Measurement points: none', model: { ...fresh, tab: 'points' } },
    // B-W2b-240: Size scale › Grade rules.
    { id: 'grade-rules', label: 'Grade rules (W2b)', model: { ...base, tab: 'graderules', gradeRules: { rules: RULES.filter((rule) => rule.scale.code === 'DEMO-EU-UOMO'), problem: null } }, note: 'The rules bound to this scale; each opens its pop-up on Sizes › Grade rules.' },
    { id: 'grade-rules-none', label: 'Grade rules: none yet', model: { ...fresh, tab: 'graderules', gradeRules: { rules: [], problem: null } }, note: '"No rules yet" with New grade rule for this scale.' },
    { id: 'grade-rules-quality', label: 'Grade rules: quality (reads)', model: { ...fresh, can: canFor('quality'), tab: 'graderules', gradeRules: { rules: [], problem: null } } },
    { id: 'grade-rules-loading', label: 'Grade rules: loading', model: { ...base, tab: 'graderules', gradeRules: { rules: null, problem: null } } },
    { id: 'grade-rules-failed', label: 'Grade rules: could not load', model: { ...base, tab: 'graderules', gradeRules: { rules: null, problem: 'problem.read.unavailable' } } },
    { id: 'where-used', label: 'Where used', model: { ...base, tab: 'whereused' } },
    { id: 'where-used-none', label: 'Where used: none', model: { ...fresh, tab: 'whereused' } },
    { id: 'where-used-failed', label: 'Where used: could not load', model: { ...base, tab: 'whereused', styles: failed('problem.read.unavailable') } },
    { id: 'archived', label: 'Archived', model: { ...base, scale: { status: 'ready', value: { ...EU_SCALE, status: 'ARCHIVED' } } } },
    { id: 'archive-dialog', label: 'Archive', model: { ...base, dialog: { kind: 'archive' } } },
    { id: 'saved', label: 'Just saved', model: { ...base, save: { state: 'idle', at: NOW }, notice: { key: 'scale.notice.added', tone: 'success', params: { count: 2 } } } },
    { id: 'refused', label: 'A reorder refused', model: { ...base, save: { state: 'failed', at: null }, notice: { key: 'problem.write.state', tone: 'danger' }, refused: { key: 'problem.write.state', reload: true, paths: [], messages: ['4 style(s) use this scale: its order stays (their ranges keep it). Add sizes before a size instead.'] } } },
    { id: 'changed', label: 'Changed meanwhile', model: { ...base, changed: { at: NOW } } },
    { id: 'loading', label: 'Loading', model: { ...base, scale: { status: 'loading' } } },
    { id: 'error', label: 'Could not load', model: { ...base, scale: { status: 'error', problem: 'problem.read.unavailable' } } },
    { id: 'not-found', label: 'Not found', model: { ...base, scale: { status: 'notFound' } } },
    { id: 'no-permission', label: 'No access', model: { ...base, can: { ...canFor('sales'), styles: false }, scale: { status: 'forbidden' } } },
  ],
})
