import { z } from 'zod'
import { output } from '@nexus/factory-domain/core/contracts'
import { HEARD_AT } from '@nexus/factory-domain/production/calls/hearers'

/** Who has an open call now, as its caller may read it (./heard.ts HeardWords): names only where the site names workers. */
export const heardOut = output({ at: z.enum(HEARD_AT), now: z.boolean(), names: z.array(z.string()), more: z.number().int(), phones: output({ sent: z.number().int(), shown: z.number().int(), office: z.number().int(), nobody: z.boolean(), /** Phones of people whose shift is over: they may be at home. */ home: z.number().int().optional() }).optional() })
