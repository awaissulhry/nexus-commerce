import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { paperMissingWords } from '@nexus/factory-domain/insights/words'
import { paperWaits } from '../../compliance/add-paper/waiting'
import type { Source } from './common'

/** The baskets a row names; more are said as "+ 3". */
const NAMED = 3

/** Pieces that passed their check, or a packed box, that wait for a paper, for the one who can add it (modules/compliance/add-paper/waiting.ts). Gone when it is there. */
export const missingPapers: Source = async ({ caller }) => {
  const { waits, complete } = await paperWaits(caller)
  const candidates: AttentionCandidate[] = waits.map((wait) => {
    const codes = wait.baskets.map((basket) => basket.code)
    return {
      kind: 'PAPER_MISSING' as const,
      state: wait.papers,
      severity: 'HIGH' as const,
      record: { type: 'Style', id: wait.style.id, label: wait.style.code },
      scope: wait.place,
      ...paperMissingWords({ papers: wait.papers, style: `${wait.style.code} ${wait.style.name}`, box: wait.boxes[0] ?? null, moreBoxes: Math.max(0, wait.boxes.length - 1), baskets: `${codes.slice(0, NAMED).join(', ')}${codes.length > NAMED ? ` + ${codes.length - NAMED}` : ''}` }),
      // A packed box has a day: its row stands before the ones that have none.
      due: wait.boxes.flatMap((box) => box.leaves ?? []).sort()[0] ?? null,
      since: wait.since,
      act: [wait.right],
      // A paper of each kind is its own row of the product; one that waits longer is not a new one.
      subKey: `${wait.papers === 'CERTIFICATE' ? 'certificate' : 'papers'}:${wait.place.siteId}:${wait.place.partyId ?? ''}`,
      condition: [wait.papers],
    }
  })
  return { kind: 'PAPER_MISSING', candidates, complete }
}
