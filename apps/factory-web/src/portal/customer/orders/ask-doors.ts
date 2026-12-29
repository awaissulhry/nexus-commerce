import type { AskChoice, AskKind } from './ask-model'

/**
 * "Ask the factory": every ask on ONE order as a door of one window, pure. A door is there only when it can be used: an ask the factory
 * closed for this customer, or that this order is past, is not drawn; one that waits for the factory's answer says so and can be taken
 * back. The last door is the chat, for everything else.
 */
export type DoorId = 'LINE' | 'DESIGN' | 'DAY' | 'ADDRESS' | 'HOLD' | 'RESUME' | 'SPLIT_SHIPMENT' | 'SAMPLE_ROUND' | 'WRONG' | 'CANCEL' | 'CHAT'

export interface AskDoor {
  readonly id: DoorId
  /** Asked already: the request that waits (its day, when it names one); null: nothing waits. */
  readonly waiting: { readonly requestId: string; readonly day: string | null; /** The factory suggests something else: the customer's turn. */ readonly suggested: boolean } | null
}

const ORDER: readonly { readonly id: DoorId; readonly kind: AskKind | null }[] = [
  { id: 'LINE', kind: 'CHANGE' },
  { id: 'DESIGN', kind: 'DESIGN' },
  { id: 'DAY', kind: 'RUSH' },
  { id: 'ADDRESS', kind: null },
  { id: 'HOLD', kind: 'HOLD' },
  { id: 'RESUME', kind: 'RESUME' },
  { id: 'SPLIT_SHIPMENT', kind: 'SPLIT_SHIPMENT' },
  { id: 'SAMPLE_ROUND', kind: 'SAMPLE_ROUND' },
  { id: 'WRONG', kind: null },
  { id: 'CANCEL', kind: 'CANCEL' },
  { id: 'CHAT', kind: null },
]

/** Whether the factory says yes or no to anything here: something wrong and the chat change nothing on the order. */
export const asksAChange = (doors: readonly AskDoor[]): boolean => doors.some((door) => door.id !== 'WRONG' && door.id !== 'CHAT')

export function askDoorsOf(input: {
  readonly choices: readonly AskChoice[]
  /** The whole order: another day (sooner or later), another address (./whole-ask.ts). */
  readonly whole: { readonly day: boolean; readonly address: boolean }
  /** This person may ask (else only what is wrong and the chat). */
  readonly mayAsk: boolean
  readonly mayReport: boolean
  readonly mayChat: boolean
}): AskDoor[] {
  const byKind = new Map(input.choices.map((choice) => [choice.kind, choice]))
  return ORDER.flatMap(({ id, kind }): AskDoor[] => {
    if (id === 'WRONG') return input.mayReport ? [{ id, waiting: null }] : []
    if (id === 'CHAT') return input.mayChat ? [{ id, waiting: null }] : []
    if (id === 'ADDRESS') return input.mayAsk && input.whole.address ? [{ id, waiting: null }] : []
    if (id === 'DAY') {
      // A sooner day that waits says so, with its way back.
      const rush = byKind.get('RUSH')
      if (!input.mayAsk || (!rush?.waiting && !input.whole.day)) return []
      return [{ id, waiting: rush?.waiting ? { requestId: rush.waiting.requestId, day: rush.waiting.day ?? null, suggested: rush.waiting.status === 'COUNTERED' } : null }]
    }
    const choice = kind && input.mayAsk ? byKind.get(kind) : undefined
    if (!choice || (!choice.possible && !choice.waiting)) return []
    // A change that waits takes one more: its lines stay open.
    return [{ id, waiting: choice.waiting && id !== 'LINE' ? { requestId: choice.waiting.requestId, day: choice.waiting.day ?? null, suggested: choice.waiting.status === 'COUNTERED' } : null }]
  })
}
