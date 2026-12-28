/** Buying — the questions before something is lost for good, in the shape the question window checks (validateImpact). Pure. */
import type { ActionImpact } from '@/design-system/grid/actions/registry'
import { plural } from './buyingWords'

/** Typed first: nothing brings it back. (Until 2026-12-25 the question named no way back, so its button stayed grey and nothing could be deleted.) */
const forGood = (phrase: string, title: string, confirmLabel: string, consequences: string[]): ActionImpact => ({
  level: 'type-to-confirm', confirmPhrase: phrase, subject: { kind: 'external-id', value: phrase }, reach: 'local-destructive', reversal: { verb: 'Delete', fidelity: 'none' }, title, confirmLabel, consequences,
})
/** The window said "external-id:" before the number or the name. */
export const DELETE_WORDS = { subject: () => 'To delete' }
export const deleteOrdersQuestion = (numbers: readonly string[]): ActionImpact => forGood(numbers.length === 1 ? numbers[0] : plural(numbers.length, 'order'), `Delete ${numbers.length === 1 ? numbers[0] : plural(numbers.length, 'order')} for good?`, 'Delete for good', [numbers.length === 1 ? 'The order, its files and its messages are gone.' : 'The orders, their files and their messages are gone.'])
export const deleteSupplierQuestion = (name: string): ActionImpact => forGood(name.trim(), `Delete ${name.trim()}?`, 'Delete supplier', ['Their products, people, messages and follow-ups go too.', 'With orders a supplier cannot be deleted: set the state to Paused.'])
/** Before a window with typed, unsaved numbers goes. */
export const leaveQuestion = (what: string): ActionImpact => ({ level: 'confirm', title: 'Leave without saving?', confirmLabel: 'Leave, do not save', consequences: [what] })
/** "They were free": the mark stays on lines of an order that is finished, and no page takes it back. */
export const freeQuestion = (pieces: number, skus: readonly string[]): ActionImpact => ({
  level: 'confirm', title: `${pieces === 1 ? 'Was this piece' : `Were these ${plural(pieces, 'piece')}`} free of charge?`, confirmLabel: 'Yes, free of charge',
  consequences: [`${skus.slice(0, 4).join(', ')}${skus.length > 4 ? ` and ${skus.length - 4} more` : ''}: they keep a cost of €0.00.`, 'They leave the list "cost not sure". This cannot be taken back here.'],
})
