/**
 * Messages — "the buyer wants another size": what we may do on each channel, best step first, in the channel's own rules.
 * One list for the card in the chat, the server that carries the step out, and the text for an AI. Pure.
 *
 *   Amazon, we ship   nobody can change the size of an order. A cancel the BUYER presses does not count against us; one we
 *                     do because of a chat does. So the best step is a text that asks them to cancel and order again.
 *   Amazon ships      nothing can be held or changed: a free return, and a new order.
 *   eBay              cancel with the reason "buyer asked to cancel" (never "out of stock": that is a defect) and a link.
 *   Shopify           the only place where the order itself can change.
 *   Etsy              agree in Etsy's own messages.
 */
import type { MessageAction } from './messages.js'

export type SizeStepId = 'cancel' | 'keep' | 'swap' | 'anyway' | 'return'
export interface SizeStep {
  id: SizeStepId
  title: string
  /** What it does, one short line. */
  what: string
  warn?: string
  best?: boolean
  /** Why it cannot be picked; null = it can. */
  held: string | null
  /** The words on Send when this step is picked. */
  send: string
  /** What the message does beside its words. */
  action: MessageAction | null
  /** What happens after the press, in order. */
  after: string[]
}
export interface SizeStepsInput {
  channel: string
  /** Who ships the order. */
  ships: 'US' | 'AMAZON'
  /** The parcel has left (or the order is closed). */
  shipped: boolean
  buyer: string
  ordered: string
  /** The size they want; null = "bigger", nobody said which. */
  wanted: string | null
  /** Free pieces of the wanted size here; null = not known. */
  wantedHere: number | null
  /** Is a piece of the ordered size kept for this order, or free here? */
  orderedHere: boolean
  /** "tomorrow 10:00": when the wait ends; null = the parcel does not wait. */
  waitEnds?: string | null
  /** Can Nexus change the lines of a Shopify order? Not before "Change the size" is built. */
  canChangeOrder?: boolean
}
export interface SizeSteps { why: string; effect: string; steps: SizeStep[] }

export function sizeSteps(input: SizeStepsInput): SizeSteps {
  const { ordered, buyer } = input
  const wanted = input.wanted ?? 'the other size'
  const none = input.wantedHere === 0 ? `${wanted} is not here: 0 pieces.` : null
  const waits = input.waitEnds ? `No answer by ${input.waitEnds}: size ${ordered} ships as ordered.` : `Size ${ordered} ships as ordered when nobody stops it.`
  const keep: SizeStep = {
    id: 'keep', title: `Keep ${ordered} and ship`, what: input.orderedHere ? `Size ${ordered} is ready for this order.` : '',
    held: input.orderedHere ? null : `Size ${ordered} is not here: 0 pieces.`, send: 'Send and release', action: 'RELEASE',
    after: [`The reply goes to ${buyer}.`, 'The parcel is released.'],
  }
  const anyway: SizeStep = {
    id: 'anyway', title: `Send size ${wanted} anyway`, what: '', warn: `Order papers still say ${ordered}.`,
    held: none ?? 'Nexus cannot swap the stock of an order yet.', send: `Send and ship ${wanted}`, action: null, after: [],
  }
  const freeReturn: SizeStep = {
    id: 'return', title: 'Offer a free return', what: `They send ${ordered} back and order ${wanted}.`, best: true, held: null, send: 'Send', action: null,
    after: [`The reply goes to ${buyer}.`, `${buyer} opens the return and orders size ${wanted}.`],
  }
  if (input.ships === 'AMAZON') return { why: 'Amazon ships this order: nobody can hold or change it.', effect: 'A return of an order Amazon ships costs no score.', steps: [freeReturn] }
  if (input.shipped) return { why: 'The parcel has left: the size cannot change any more.', effect: 'A return has no effect on the cancel rate.', steps: [freeReturn] }

  switch (input.channel) {
    case 'AMAZON': return {
      why: 'Amazon does not let a seller change the size in an order.',
      effect: 'A cancel that the buyer asks for in “Your Orders” does not count against us.',
      steps: [
        {
          id: 'cancel', best: true, title: `Ask the buyer to cancel and order ${wanted}`, what: 'Their cancel does not count against us.', held: null, send: 'Send', action: null,
          after: [`The reply goes to ${buyer}. The parcel stays here.`, `${buyer} presses “Cancel items” on Amazon, then orders ${wanted}.`, waits],
        }, keep, anyway,
      ],
    }
    case 'EBAY': return {
      why: 'eBay does not let a seller change the size in an order.',
      effect: '“Buyer asked to cancel” is not a defect. “Out of stock” is one: Nexus never picks it for you.',
      steps: [
        {
          id: 'cancel', best: true, title: `Cancel, reason “buyer asked”, and send the link to ${wanted}`, what: `The money goes back. They buy ${wanted}.`, held: none, send: 'Cancel and send the link', action: 'CANCEL_ORDER',
          after: ['Nexus cancels on eBay with the reason “buyer asked to cancel”.', 'The money goes back to the buyer.', `The reply goes out with the eBay link to size ${wanted}.`],
        }, keep, anyway,
      ],
    }
    case 'ETSY': return {
      why: 'Etsy lets nobody change an order from outside.', effect: 'No effect on any score.',
      steps: [
        { id: 'cancel', best: true, title: `Agree on ${wanted} in Etsy’s messages`, what: 'Copy the text and paste it on Etsy.', held: none, send: 'Copy and open Etsy', action: null, after: ['The text is copied and the chat opens on Etsy.', waits] },
        { ...keep, send: 'Copy and open Etsy', action: null }, anyway,
      ],
    }
    default: {
      const swapHeld = none ?? (input.canChangeOrder ? null : input.channel === 'SHOPIFY' ? 'Nexus cannot change the order yet. Change it in Shopify, then release the parcel.' : 'Nexus cannot change the lines of this order yet.')
      return {
        why: 'Your own shop can change an order that has not left.', effect: 'No effect on any score.',
        steps: [
          {
            id: 'swap', best: !swapHeld, title: `Change to ${wanted} in the order`, what: 'Order, invoice and stock then all say the same.', held: swapHeld, send: `Change to ${wanted} and tell ${buyer}`, action: 'CHANGE_SIZE',
            after: [`The order says 1 × ${wanted} in place of 1 × ${ordered}.`, `${ordered} is free again, ${wanted} is kept.`, `${buyer} gets the reply.`, 'The parcel is released.'],
          },
          { ...keep, ...(swapHeld ? { best: !keep.held } : {}) },
          { id: 'cancel', title: 'Cancel and pay back', what: 'The money goes back in full.', held: null, send: 'Cancel and tell the buyer', action: 'CANCEL_ORDER', after: ['Nexus cancels the order and pays it back.', `${buyer} gets the reply.`] },
        ],
      }
    }
  }
}
