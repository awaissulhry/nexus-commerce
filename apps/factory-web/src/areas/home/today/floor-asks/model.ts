import { mayAnswerFloor } from '../../design-desk/model'
import type { FloorAsk } from '../../../sales/orders/record/production/floor-asks'

/** The question a row of Today is about, among its order's (its key ends with the question's id). */
export const askOfRow = (item: { readonly key: string }, asks: readonly FloorAsk[] | null): FloorAsk | null => asks?.find((ask) => item.key.endsWith(`:${ask.callId}`)) ?? null

/** What this person may do with it from the row: give it to a designer (nobody on the order has it), answer it. */
export const floorDoorsOf = (ask: Pick<FloorAsk, 'noDesigner'>, permissions: readonly string[]): { readonly giveTo: { readonly id: string; readonly name: string } | null; readonly answer: boolean } => ({
  giveTo: ask.noDesigner?.giveTo[0] ?? null,
  answer: mayAnswerFloor(permissions),
})
