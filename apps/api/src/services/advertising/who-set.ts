/**
 * Who stands behind an actor of a log, in the words after "set by": the name of a person, “the rule “Too dear””, the Brain, an engine by
 * the name the pages give it. One place for Amazon (rollback.service.ts) and eBay (marketing/ebay-take-back.ts). Null: not known.
 */
import { classifyActor, engineLabel, PERSON_STARTED_ACTORS } from './ads-engine-actors.js'
import { actorNames } from './waste/hold.js'

/** `me`: the person who reads it; what they set themselves is "you". */
export async function whoSet(actor: string | null | undefined, me?: string | null): Promise<string | null> {
  const who = classifyActor(actor)
  if (who.kind === 'unknown' || !actor) return null
  if (who.kind === 'engine') return who.engine === 'bid-brain' || who.engine.startsWith('brain-') ? 'the Brain' : `“${engineLabel(who.engine)}”`
  if (who.kind === 'rule-candidate') { const key = `automation:${who.ruleId}`, name = (await actorNames([key])).get(key); return name ? `the rule “${name}”` : 'a rule' }
  // A person who started a job by hand stands there without a name; an older row has the id of a person without "user:".
  if (PERSON_STARTED_ACTORS.includes(actor)) return null
  const key = actor.startsWith('user:') ? actor : `user:${actor}`
  if (me && key === (me.startsWith('user:') ? me : `user:${me}`)) return 'you'
  return (await actorNames([key])).get(key) || null
}
