import type { ActivityRow, RowState } from '../_lib/types'
/** The colour of a row's word, the same in Activity, on a channel and in its log. */
const STATE_TONE: Record<RowState, 'info' | 'success' | 'danger' | 'warning' | 'neutral'> = { wait: 'info', ok: 'success', bad: 'danger', slow: 'warning', off: 'neutral' }
/** Refused is a "no" of the channel, not a fault of the way: its own colour, like in the plan. */
export const toneOf = (row: Pick<ActivityRow, 'state' | 'word'>) => (row.word === 'Refused' ? 'warning' as const : STATE_TONE[row.state])
