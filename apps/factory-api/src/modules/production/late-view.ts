import { z } from 'zod'
import { output } from '@nexus/factory-domain/core/contracts'
import { LATE_WHYS } from '@nexus/factory-domain/production/late'

/** Which of the two "late" it is, and its days (factory-domain production/late): the same shape in every answer that says late. */
export const lateView = output({ why: z.enum(LATE_WHYS), days: z.number().int() })
