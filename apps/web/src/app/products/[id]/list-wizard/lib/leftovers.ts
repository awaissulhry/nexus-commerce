/**
 * What stands in a step and is not saved yet.
 *
 * Every step saves what is typed after a short wait. The wizard's bar (Continue, Back, Save draft & close) used to go on without
 * that: the channels ticked in step 1 were gone, and so was a price typed half a second before. Now a step hands over what is left
 * (`setBeforeLeave`), and it goes out in the same save as the new step.
 */
import type { ChannelTuple } from '../ListWizardClient'

export interface StepLeftovers {
  /** Merged into the wizard's state, as `updateWizardState` does. */
  state?: Record<string, unknown>
  channels?: ChannelTuple[]
  channelStates?: Record<string, Record<string, unknown>>
}

/** `forward`: the person goes on with Continue; else they go back, to another step or out of the wizard. */
export type BeforeLeave = (forward: boolean) => StepLeftovers | null

/** The parts of the save: only what a step handed over, so that an untouched part is never sent. */
export function leftoversToSave(state: Record<string, unknown>, left: StepLeftovers | null): StepLeftovers {
  return {
    ...(left?.state && Object.keys(left.state).length > 0 ? { state: { ...state, ...left.state } } : {}),
    ...(left?.channels ? { channels: left.channels } : {}),
    ...(left?.channelStates && Object.keys(left.channelStates).length > 0 ? { channelStates: left.channelStates } : {}),
  }
}

/** Step 1, not going on: only what the person changed. An untouched default stays open, so that a listing preset can still fill it. */
export function changedChannelChoices(
  was: { skuStrategy: object; fulfillmentMethod: string; channels: ChannelTuple[] },
  now: { skuStrategy: object; fulfillmentMethod: string; channels: ChannelTuple[] },
  savedStrategy: object | undefined,
): StepLeftovers | null {
  const old = was.skuStrategy as Record<string, unknown>
  const strategy = Object.fromEntries(Object.entries(now.skuStrategy).filter(([key, value]) => value !== old[key]))
  const state: Record<string, unknown> = {}
  if (Object.keys(strategy).length) state.skuStrategy = { ...savedStrategy, ...strategy }
  if (now.fulfillmentMethod !== was.fulfillmentMethod) state.fulfillmentMethod = now.fulfillmentMethod
  const keys = (rows: ChannelTuple[]) => rows.map((c) => `${c.platform}:${c.marketplace}`).sort().join('|')
  const channels = keys(now.channels) !== keys(was.channels) ? now.channels : undefined
  return Object.keys(state).length || channels ? { state, ...(channels ? { channels } : {}) } : null
}
