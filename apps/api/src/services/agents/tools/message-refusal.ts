/** Messages for Claude — a press that cannot be done (services/messages/refusal.ts) is an answer of the tool in the page's own words, not a crash. */
import { MessageRefusal } from '../../messages/refusal.js'
import type { ToolResult } from '../tool-types.js'

export async function inWords(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof MessageRefusal) return { ok: false, error: error.message }
    throw error
  }
}
