/** The words the next look of "Keep the pace" says beside each campaign. Short: they stand in a table. */
export const AUTO_PACE_WORDS = {
  same: 'It has the right budget already.',
  locked: 'You locked this budget.',
  person: 'A change of yours is on its way. The helper steps back.',
  waits: 'It would go up, but another budget has to go down first, and that one waits for a change of yours.',
  down: 'Its part of the money that is left.',
  up: 'It gets more: its part of the money that is left is bigger than its budget.',
  min: 'Its part would be less. It stops at the lowest budget you set.',
  max: 'Its part would be more. It stops at the highest budget you set.',
  floor: 'Its part would be less. The lowest budget at Amazon is 1.',
  tooFar: (way: 'up' | 'down', pct: number) => `More than ${way === 'down' ? '−' : '+'}${pct}% in one day. Nexus sends nothing, and the old budget stays.`,
} as const
