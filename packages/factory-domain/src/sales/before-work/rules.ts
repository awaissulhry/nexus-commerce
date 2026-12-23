/**
 * BEFORE THE WORK STARTS: the four things of an order that is not confirmed yet — the design, the price, the pieces and sizes, the day. Each line
 * says who has it and since when. None of them holds the Confirm: what is open goes on after it. Pure.
 */

/**
 *   NOT_NEEDED  every piece is a product as it is: nobody draws anything (mustBeDrawn)
 *   NOBODY      something must be drawn, and nobody has it
 *   DESIGNER    a designer has it (also again, once a change was passed on to them)
 *   OFFICE      the designer is ready: the office looks at it and sends it
 *   CUSTOMER    the customer was asked and has not answered
 *   CHANGE      the customer wants something else: the office passes it on, or answers
 *   YES         the customer said yes
 *   BEFORE      the customer was asked, with a yes or without one, and the order got another picture since: the office asks again
 *   BACK        the office took the customer's answer back: it counts no more, and the office asks again
 */
export const DESIGN_STEPS = ['NOT_NEEDED', 'NOBODY', 'DESIGNER', 'OFFICE', 'CUSTOMER', 'CHANGE', 'YES', 'BEFORE', 'BACK'] as const
export type DesignStep = (typeof DESIGN_STEPS)[number]

/**
 * ONE rule before and after the Confirm: a line must be drawn while it names no product of ours, or names the customer's own design that is still
 * being drawn. A product as it is needs no drawing, so nothing of it waits for a mockup.
 */
export const mustBeDrawn = (style: { readonly status: string; readonly brandPartyId: string | null } | null): boolean => style === null || (style.brandPartyId !== null && style.status === 'DRAFT')

export interface DesignFacts {
  /** Something of the order is no product of ours yet: it must be drawn. */
  readonly needed: boolean
  /** The newest question to the customer about the design; null: never asked. */
  readonly ask: { readonly status: string; readonly at: Date; /** The customer's change was passed on to a designer. */ readonly passedAt: Date | null; /** The office took the answer back. */ readonly back?: boolean; /** The order has another picture since. */ readonly pictureBefore?: boolean } | null
  /** The designer's finished design that waits for the office; null: none waits. */
  readonly handedOver: Date | null
  /** A designer is on the order. */
  readonly withDesigner: boolean
}

export function designStepOf({ needed, ask, handedOver, withDesigner }: DesignFacts): DesignStep {
  // A design handed over after the last question is newer than its answer: the office looks first.
  if (handedOver && (!ask || handedOver > ask.at)) return 'OFFICE'
  if (ask?.back) return 'BACK'
  if (ask?.pictureBefore && (ask.status === 'OPEN' || ask.status === 'APPROVED')) return 'BEFORE'
  if (ask?.status === 'OPEN') return 'CUSTOMER'
  if (ask?.status === 'APPROVED') return 'YES'
  if (ask?.status === 'APPROVED_WITH_CHANGES' || ask?.status === 'REFUSED') return ask.passedAt ? 'DESIGNER' : 'CHANGE'
  if (withDesigner) return 'DESIGNER'
  return needed ? 'NOBODY' : 'NOT_NEEDED'
}

/** Nothing is left to do about the design. */
export const designReady = (step: DesignStep): boolean => step === 'YES' || step === 'NOT_NEEDED'
