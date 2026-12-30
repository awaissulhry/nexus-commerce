/**
 * Round 37 — a stored or asked change with its arguments as its tool will read them (tool-types.ts `argsAsRun`), by the tool's name. For every
 * lock and every rule that looks into the arguments: what was typed (" change:1", "END") is not what runs.
 */
import { getTool } from './tool-registry.js'
import { argsAsRun } from './tool-types.js'

/** The arguments as they will run. Null: Nexus does not know the tool, or they do not pass its schema: a lock is shut then. */
export function readAsRun(toolName: string, args: unknown): Record<string, unknown> | null {
  const tool = getTool(toolName)
  return tool ? argsAsRun(tool, args) : null
}
/** The change with these arguments; as typed when they cannot be read (for words, and for rules that only ever hold more). */
export const asRun = <T extends { toolName: string; args?: unknown }>(change: T): T => ({ ...change, args: readAsRun(change.toolName, change.args) ?? change.args })
