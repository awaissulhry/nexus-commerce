import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { portalRecordPath } from '@nexus/factory-domain/portal/home/links'
import { KIND_RULES, taskAnchor, taskArea, taskWords, type PortalLocale, type TaskSide, type Words } from '@nexus/factory-domain/portal/tasks/kinds'
import { dueStateOf, UNDO_WINDOW_MS } from '@nexus/factory-domain/portal/tasks/rules'
import type { CommandTx } from '../../../core/command'
import type { PartnerLabel } from './partner-label'
import type { TaskRow } from './store'
import { sourceOf } from './sources'

const NO_NAMES: ReadonlyMap<string, string> = new Map()

/** The display names of the people tasks are handed to (B-W2b-F14), read in the caller's scope (the partner reads its own party's people). */
export async function assigneeNames(client: FactoryClient | CommandTx, rows: readonly Pick<TaskRow, 'assigneeId'>[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : [])))]
  if (ids.length === 0) return new Map()
  return new Map((await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })).map((person) => [person.id, person.displayName]))
}

/**
 * A task as the office and the portal read it (B-W2b-167); B-W2b-F14: who of the party has it (null: anyone).
 * owr-s3-21: `label` — the record's label in each language (the office's: ./office-label.ts; a partner's: ./partner-label.ts), so
 * each language of `words` is in its own words; without it the one label the task keeps. `record.words` gives both, `record.label`
 * stays one text (the row's own: the office reads it as it was asked).
 * Videos 2026-12-20 PR-5 (#1618): `side` — the office's Italian says "tu", the partner's (partnerTaskView, the handover) "voi".
 */
export function taskView(row: TaskRow, now: Date, /** The clock of the company that asks: what is due today. */ zone: string, names: ReadonlyMap<string, string> = NO_NAMES, label?: Words, side: TaskSide = 'OFFICE') {
  const rule = KIND_RULES[row.kind]
  const labels = label ?? { it: row.recordLabel, en: row.recordLabel }
  return {
    id: row.id,
    kind: row.kind,
    verb: { it: rule.verb.it, en: rule.verb.en },
    words: { it: taskWords(row.kind, labels.it, 'it', row.sourceKey, side), en: taskWords(row.kind, labels.en, 'en', row.sourceKey, side) },
    record: { type: row.recordType, id: row.recordId, label: row.recordLabel, words: { it: labels.it, en: labels.en } },
    companyId: row.companyId,
    dueAt: row.dueAt ? toUtcIso(row.dueAt) : null,
    due: row.status === 'OPEN' ? dueStateOf(row.dueAt, now, zone) : ('NONE' as const),
    askedBy: row.askedByName,
    status: row.status,
    closedAt: row.closedAt ? toUtcIso(row.closedAt) : null,
    area: taskArea(row.kind, null, row.sourceKey), // owr-s3-asks: its source's area
    assignee: row.assigneeId ? { id: row.assigneeId, displayName: names.get(row.assigneeId) ?? null } : null,
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
  }
}

/**
 * The partner's row: the record's page at the task, whether it can be marked done here, whether Undo is still offered;
 * th3b follow-up 5: `labels` (partnerTaskLabelsOf) — what the partner reads of the record instead of the office's label;
 * B-W2b-F14: whether it is handed to this person (`mine`) and whether they may take it or hand it on (an open task, not a
 * preview).
 * owr-s3-21: the label in the reader's language — `words` and `record.words` in both, `record.label` in the person's own (`locale`:
 * the language their portal is in); `yours` and `detail`: the label's parts, for a page that words the row itself ("Your order 11 ·
 * revision 1"): the party's own number, never the office's.
 */
export function partnerTaskView(
  row: TaskRow,
  now: Date,
  facts: { readonly zone: string; readonly partyCode: string; readonly personId: string; readonly preview: boolean; readonly locale: PortalLocale; readonly names?: ReadonlyMap<string, string>; readonly partnerKind?: string | null; readonly labels?: ReadonlyMap<string, PartnerLabel> },
) {
  const source = sourceOf(row.sourceKey)
  const label = facts.labels?.get(row.id)
  const words: Words = label?.words ?? { it: row.recordLabel, en: row.recordLabel }
  return {
    // th3b follow-up 5 (§0.5): the record as the partner reads it (./partner-label.ts: a customer's own numbers), never the office's.
    ...taskView({ ...row, recordLabel: words[facts.locale] }, now, facts.zone, facts.names, words, 'PORTAL'),
    yours: label?.yours ? { kind: label.yours.kind, seq: label.yours.seq, words: { it: label.yours.words.it, en: label.yours.words.en } } : null,
    detail: label?.detail ? { it: label.detail.it, en: label.detail.en } : null,
    // owr-s3-22: the approval's kind of a task that answers one of this party's approvals (partnerTaskLabelsOf); absent otherwise.
    ...(label?.approval ? { approval: label.approval } : {}),
    ...depositOf(row.sourceKey),
    // B-W2b-F17: the area as the person's partner kind has it (a supplier's approvals on Home), as the badges count it.
    area: taskArea(row.kind, facts.partnerKind, row.sourceKey),
    mine: row.assigneeId === facts.personId,
    canAssign: !facts.preview && row.status === 'OPEN',
    link: portalRecordPath(facts.partyCode, row.recordType, row.recordId, taskAnchor(row) /* owr-s3-asks: a floor question opens the chat at its message */),
    canMarkDone: !facts.preview && row.status === 'OPEN' && source?.partnerDone === true,
    canUndo: !facts.preview && row.status === 'DONE' && row.doneById === facts.personId && row.closedAt !== null && now.getTime() - row.closedAt.getTime() <= UNDO_WINDOW_MS,
  }
}

/** The deposit a task was opened for (`DepositRequest:<id>`). */
const depositOf = (sourceKey: string): { readonly depositRequestId?: string } => {
  const [source, id] = sourceKey.split(':')
  return source === 'DepositRequest' && isUuid(id) ? { depositRequestId: id } : {}
}
