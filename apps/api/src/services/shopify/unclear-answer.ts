import { GatewayNoAnswer } from '../gateway/gateway.js'

/** Shopify may have done it although no clear answer came: no answer at all, a fault on its side, or an answer nobody can read. */
export const nobodyKnows = (error: unknown): boolean => error instanceof GatewayNoAnswer || error instanceof SyntaxError || /HTTP 5\d\d|returned no|internal|timed? ?out|abort/i.test(error instanceof Error ? error.message : String(error))
