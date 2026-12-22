import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { OK_WORDS } from '@nexus/factory-domain/threads/chat/oks'

/** "OK" and "Later" under a message (chat/oks.ts): how many said each, what the reader said, and who of them the reader reads by name. */
export const oksView = output({ ok: z.number().int(), later: z.number().int(), mine: z.enum(OK_WORDS).nullable(), who: z.array(z.string()).optional() })
const okBody = input({ word: z.enum(OK_WORDS).nullable() })
export const okMessageContract = defineContract({ params: input({ messageId: id() }), body: okBody, response: { 200: output({ messageId: id(), oks: oksView }) } })
export const okFloorMessageContract = defineContract({ params: input({ key: z.string().min(1).max(64), messageId: id() }), body: okBody, response: { 200: output({ messageId: id(), oks: oksView }) } })
