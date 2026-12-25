/**
 * Messages — "the buyer wants another size": what we may do on each channel, best step first, in the channel's own rules.
 * One list for the card in the chat, the server that carries the step out, and the text for an AI. Pure.
 *
 *   Amazon, we ship   nobody can change the size of an order. A cancel the BUYER presses does not count against us; one we
 *                     do because of a chat does. So the best step is a text that asks them to cancel and order again.
 *   Amazon ships      nothing can be held or changed: a return, and a new order. Who pays the way back is said only when a rule says it.
 *   eBay              cancel with the reason "buyer asked to cancel" (never "out of stock": that is a defect) and a link.
 *                     While Nexus may not cancel on eBay, the buyer asks for the cancel there: also no defect.
 *   Shopify           the only place where the order itself can change: Nexus does it, while its switch is on.
 *   Etsy              agree in Etsy's own messages.
 *   "Send it anyway"  on every channel where WE ship: Nexus swaps the piece, and the order on the channel keeps its size.
 *
 * The wanted size is not here: nobody is asked to order it again. The best step says so and asks what they want.
 * "Keep the ordered size" is never the best step for a buyer who wants another one: one press would ship the wrong size.
 */
import type { MessageAction } from './messages.js'

export const SIZE_STEP_IDS = ['cancel', 'keep', 'swap', 'anyway', 'return', 'ask'] as const
export type SizeStepId = (typeof SIZE_STEP_IDS)[number]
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
  /** The ready answer of this step for the write box; null = there is none. The server writes it (size-texts.ts). */
  reply?: { text: string; textEn: string } | null
}
export interface SizeStepsInput {
  /** What the buyer's answer says (size-answer.ts); left out = they want another size. */
  kind?: 'RIGHT' | 'OTHER' | 'QUESTION' | 'UNCLEAR'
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
  /** Can Nexus change the size of the order itself (Shopify), or only of what is sent (every other channel)? Its switch on the server. */
  canChangeOrder?: boolean
  canSwap?: boolean
  /** May Nexus cancel on eBay now (its switch on the server)? */
  canCancel?: boolean
  /** What Returns › Rules says for this order. Left out, or `pays` null: nobody knows, so no text promises anything. */
  wayBack?: WayBack
}
/** Who pays the way back when a size does not fit; the days to send it back; `notTaken` = an exception says so. */
export interface WayBack { pays: 'US' | 'BUYER' | null; days: number | null; notTaken?: boolean }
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
    held: none ?? (!input.canSwap ? 'Changing a size is switched off on this server.' : !input.wanted ? 'Say first which size they want.' : input.channel === 'ETSY' ? 'Press “Change size” in the order first, then copy your answer.' : null),
    send: `Send and ship ${wanted}`, action: 'CHANGE_SIZE',
    after: [`${wanted} is kept for this order, ${ordered} is free again.`, `Pick list and label say ${wanted}. The order on ${input.channel === 'AMAZON' ? 'Amazon' : input.channel === 'EBAY' ? 'eBay' : 'the channel'} still says ${ordered}.`, `${buyer} gets the reply.`],
  }
  const pays = input.wayBack?.pays ?? null
  const sendBack: SizeStep = {
    id: 'return', title: 'Offer a return', what: `They send ${ordered} back and order ${wanted}.${pays === 'US' ? ' We pay the way back.' : pays === 'BUYER' ? ' They pay the way back.' : ''}`, best: true,
    ...(pays ? {} : { warn: input.channel === 'AMAZON' ? 'Amazon decides who pays the way back. The text does not say it.' : 'Nexus does not know who pays the way back. The text does not say it.' }),
    held: input.wayBack?.notTaken ? 'An exception in Returns › Rules says: not taken back. Write the answer yourself.' : null, send: 'Send', action: null,
    after: [`The reply goes to ${buyer}.`, `${buyer} opens the return and orders size ${wanted}.`],
  }
  if (input.kind === 'QUESTION') return { why: 'They ask first. All sizes with centimetres and stock are beside the chat.', effect: '', steps: [] }
  if (input.kind === 'UNCLEAR') return { why: 'Read the answer, then decide.', effect: '', steps: [] }
  if (input.kind === 'RIGHT') {
    const waiting = !!input.waitEnds
    return {
      why: waiting ? 'The parcel waits for this answer.' : 'Nothing has to change.', effect: 'No effect on any score.',
      steps: [{ ...keep, best: true, title: waiting ? `Size ${ordered} is right: release the parcel` : `Say thank you: size ${ordered} ships`, ...(waiting ? {} : { send: 'Send', action: null, after: [`The reply goes to ${buyer}.`] }) }],
    }
  }
  if (input.ships === 'AMAZON') return { why: 'Amazon ships this order: nobody can hold or change it.', effect: 'A return of an order Amazon ships costs no score.', steps: [sendBack] }
  if (input.shipped) return { why: 'The parcel has left: the size cannot change any more.', effect: 'A return has no effect on the cancel rate.', steps: [sendBack] }

  const ask: SizeStep = {
    id: 'ask', best: true, title: `Say that ${wanted} is not here, and ask`, what: `They choose: ship ${ordered}, or cancel.`, held: null, send: input.channel === 'ETSY' ? 'Copy and open Etsy' : 'Send', action: null,
    after: [`The reply goes to ${buyer}. The parcel stays here.`, waits],
  }
  const steps = stepsOfChannel()
  // Every other step needs the size that is not here: two choices are left, and the card stays small.
  return none ? { ...steps, steps: [ask, input.channel === 'ETSY' ? { ...keep, send: 'Copy and open Etsy', action: null } : keep] } : steps

  function stepsOfChannel(): SizeSteps { switch (input.channel) {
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
        !input.canCancel ? {
          id: 'cancel', best: true, title: `Ask the buyer to cancel on eBay and buy ${wanted}`, what: 'A cancel they ask for is not a defect.', held: null, send: 'Send', action: null,
          after: [`The reply goes to ${buyer}, with the eBay link. The parcel stays here.`, `${buyer} asks for the cancel on eBay: accept it there.`, `${buyer} buys size ${wanted}.`, waits],
        } : {
          id: 'cancel', best: true, title: `Cancel, reason “buyer asked”, and send the link to ${wanted}`, what: `The money goes back. They buy ${wanted}.`, held: none, send: 'Cancel and send the link', action: 'CANCEL_ORDER',
          after: ['Nexus asks eBay to cancel, reason “buyer asked to cancel”.', 'eBay pays the buyer back. Then Nexus cancels the order here too.', `The reply goes out with the eBay link to size ${wanted}.`],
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
      const shop = input.channel === 'SHOPIFY' ? 'Shopify' : 'the shop'
      return {
        why: 'Your own shop can change an order that has not left.', effect: 'No effect on any score.',
        steps: [
          input.canChangeOrder ? {
            id: 'swap', best: true, title: `Change to ${wanted} in the order`, what: 'Order, invoice and stock then all say the same. Only for the same price.', held: none ?? (input.wanted ? null : 'Say first which size they want.'), send: `Change to ${wanted} and tell ${buyer}`, action: 'CHANGE_SIZE',
            after: [`The order says ${wanted} in place of ${ordered}.`, `${ordered} is free again, ${wanted} is kept.`, `${buyer} gets the reply.`, 'The parcel can go.'],
          } : {
            id: 'swap', best: true, title: `Tell them: size ${wanted} comes`, what: '', warn: `Change the order in ${shop} first. Nexus cannot do it yet.`, held: none, send: 'Send', action: null,
            after: [`First you change ${ordered} to ${wanted} in ${shop}.`, `The reply goes to ${buyer}.`, 'Then release the parcel, on the right.'],
          },
          keep,
          { id: 'cancel', title: 'Cancel and pay back', what: '', held: `Nexus cannot pay back with a cancel yet. Do it in ${shop}, then write.`, send: 'Cancel and tell the buyer', action: 'CANCEL_ORDER', after: [] },
        ],
      }
    }
  } }
}
