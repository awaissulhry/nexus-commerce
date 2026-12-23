import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { floorWrite, seg, type TaskOutcome } from '../../tasks/shared/task-api'

const measuresSchema = z.object({ confirmed: z.boolean(), measures: z.array(z.object({ code: z.string(), name: z.string().nullable(), value: z.string(), unit: z.string() })) })
export type OpenedMeasures = z.infer<typeof measuresSchema>

/** The measures of the person the garment is for: asked anew each time, written down by the office, and never kept on the device. */
export const openMeasures = (api: ApiClient, bundleId: string): Promise<TaskOutcome<OpenedMeasures>> => floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/measures`, { schema: measuresSchema })
