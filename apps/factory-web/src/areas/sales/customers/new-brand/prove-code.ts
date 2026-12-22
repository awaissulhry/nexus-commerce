import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'

/** Proves the authenticator's code on this session; answers until when it holds. The same call as the code's own window (useStepUp). */
export const proveCode = (api: ApiClient, code: string): Promise<string> => api.post('/auth/office/step-up', { body: { code }, schema: z.object({ stepUpUntil: z.string() }) }).then((answer) => answer.stepUpUntil)
