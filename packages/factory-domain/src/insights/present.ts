import { createHash } from 'node:crypto'
import { heldGrains } from '../auth/grains/grains'
import { KIND_RULES, visibleAmounts, amountWords, daysFrom, rowKeyOf, SEVERITY_WORDS, groupOf, dueWord, DAY_MS, whyMine, compareItems, type AttentionCandidate, type AttentionItem, type Viewer, type PhraseRef } from './attention'
import type { Phrase } from './words'

/**
 * owr-b-50: server-only (it hashes with node:crypto). The row's condition fingerprint and the rows as a viewer gets them, moved out of
 * insights/attention.ts, which the web's screens reach (Today's waiting list, the dashboards) for its kinds, rules and words: keeping the
 * hash there pulled Next's crypto polyfill (441 KB) into the browser bundle. Only the API calls these.
 */

/**
 * The row's CONDITION: a fingerprint of what makes it need a person now — its state, due date, since when it waits and
 * the codes of its condition. What a person does about a row (resolve with a note, acknowledge) holds for its condition:
 * a resolved row leaves Today until its condition changes (a promise date moved, a lot blocked again, another check
 * failing), and comes back then. 32 hex characters of SHA-256.
 */
export function conditionOf(candidate: Pick<AttentionCandidate, 'kind' | 'state' | 'due' | 'since' | 'condition'>): string {
  const material = JSON.stringify([candidate.kind, candidate.state, candidate.due ?? null, candidate.since.toISOString(), [...(candidate.condition ?? [])].sort()])
  return createHash('sha256').update(material).digest('hex').slice(0, 32)
}

const refOf = (value: Phrase): PhraseRef => ({ key: value.key, params: value.params })

/** The row as the viewer gets it: grouped, due in days, amounts only with their grain (the sentence too). */
export function presentItem(viewer: Viewer, candidate: AttentionCandidate, why: Phrase): AttentionItem {
  const kindRule = KIND_RULES[candidate.kind]
  const amounts = visibleAmounts(candidate.amounts, heldGrains(viewer.actor))
  const field = candidate.amounts?.inSentence
  const quoted = field && amounts ? amountWords(field, amounts) : null
  const sentence = candidate.sentence.text
  const days = candidate.due === null ? null : daysFrom(viewer.today, candidate.due)
  return {
    key: rowKeyOf(candidate),
    condition: conditionOf(candidate),
    kind: candidate.kind,
    state: candidate.state,
    category: kindRule.category,
    severity: candidate.severity,
    severityWord: SEVERITY_WORDS[candidate.severity],
    group: groupOf(candidate.severity, days),
    record: candidate.record,
    ...(candidate.anchor ? { anchor: candidate.anchor } : {}),
    companyId: candidate.scope.companyId,
    siteId: candidate.scope.siteId,
    partyId: candidate.scope.partyId,
    sentence: quoted ? `${sentence.replace(/[.:]$/, '')} (${quoted}).` : sentence,
    why: why.text,
    blocks: candidate.blocks?.text ?? null,
    words: { sentence: refOf(candidate.sentence), why: refOf(why), blocks: candidate.blocks ? refOf(candidate.blocks) : null },
    sentenceFigure: quoted && field ? field : null,
    due: candidate.due === null || days === null ? null : { date: candidate.due, days, word: dueWord(days) },
    since: candidate.since,
    ...(candidate.dueAt ? { dueAt: candidate.dueAt } : {}),
    ageDays: Math.max(0, Math.floor((viewer.now.getTime() - candidate.since.getTime()) / DAY_MS)),
    decide: kindRule.decide,
    amounts,
  }
}

/** The viewer's rows of these candidates, ranked. */
export function attentionFor(viewer: Viewer, candidates: readonly AttentionCandidate[]): AttentionItem[] {
  const items: AttentionItem[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    const why = whyMine(viewer, candidate)
    if (why === null) continue
    const item = presentItem(viewer, candidate, why)
    if (seen.has(item.key)) continue
    seen.add(item.key)
    items.push(item)
  }
  return items.sort(compareItems)
}
