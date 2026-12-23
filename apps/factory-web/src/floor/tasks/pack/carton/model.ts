/** A hold's reason code (factory-db ShipmentHoldReason) the floor words; another code reads as "a hold". */
export const HOLD_REASONS = ['CREDIT', 'DEPOSIT', 'BALANCE_UNPAID', 'QUALITY', 'CUSTOMER_REQUEST', 'OTHER'] as const
export type HoldReason = (typeof HOLD_REASONS)[number]
export const holdReasonOf = (reason: string): HoldReason => ((HOLD_REASONS as readonly string[]).includes(reason) ? (reason as HoldReason) : 'OTHER')
