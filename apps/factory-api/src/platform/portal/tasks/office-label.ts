import type { FactoryClient } from '@nexus/factory-db'
import { KIND_RULES as APPROVAL_KINDS, type ApprovalKind, type Words } from '@nexus/factory-domain/approvals-out/kinds'
import type { CommandTx } from '../../../core/command'
import { approvalRestOf, approvalWords, RECORD_WORDS } from './partner-label'
import { sampleLabelsOf } from './sample-label'
import type { TaskRow } from './store'

/**
 * owr-s3-21: what the OFFICE reads of an approval's task, in both languages. The task keeps ONE label, written in the language the
 * office asked in — the party's ("Ordine modificato · SO-2026-0042 · revisione 2") — and it filled both languages of the task's
 * words: an office person reading English read the Italian label. Built from its facts instead: the approval's kind in each
 * language and the record with the office's own numbers — a revised order by its order and revision, a proof by its order and line,
 * a concession by its NCR and number (the labels their adapters write: sales/orders/reacceptance, approvals-out/proof,
 * quality/ncr/concession-answer), a sample round and a swatch by their own words (./sample-label.ts). Any other record says the same
 * in both languages (a number, a code, a name): it keeps what the label says after the kind's name.
 *
 * For the office only, read in the office's scope: these are the office's numbers (SO-…, NCR-…). A partner reads ./partner-label.ts,
 * never this. A task that is no approval, or a label that is not "<kind's name> · <record>", is not listed: it stays as it is.
 */

type Client = FactoryClient | CommandTx
type Labelled = Pick<TaskRow, 'id' | 'recordType' | 'recordId' | 'recordLabel'>

const sameWords = (text: string): Words => ({ it: text, en: text })
const counted = (number: string, word: Words, count: number): Words => ({ it: `${number} · ${word.it} ${count}`, en: `${number} · ${word.en} ${count}` })

/** The office's label of each approval task (by task id), in both languages. */
export async function officeTaskLabelsOf(client: Client, tasks: readonly Labelled[]): Promise<Map<string, Words>> {
  const asked = tasks.filter((task) => task.recordType === 'ApprovalRequest')
  if (asked.length === 0) return new Map()
  const approvals = new Map((await client.approvalRequest.findMany({ where: { id: { in: [...new Set(asked.map((task) => task.recordId))] } }, select: { id: true, kind: true, recordType: true, recordId: true } })).map((row) => [row.id, row] as const))
  const found = async <Row extends { id: string }>(type: string, read: (ids: string[]) => Promise<Row[]>): Promise<Map<string, Row>> => {
    const ids = [...new Set([...approvals.values()].filter((row) => row.recordType === type).map((row) => row.recordId))]
    return new Map((ids.length === 0 ? [] : await read(ids)).map((row) => [row.id, row] as const))
  }
  const lines = await found('SalesOrderLine', (ids) => client.salesOrderLine.findMany({ where: { id: { in: ids } }, select: { id: true, seq: true, order: { select: { number: true } } } }))
  const amendments = await found('SalesOrderAmendment', (ids) => client.salesOrderAmendment.findMany({ where: { id: { in: ids } }, select: { id: true, revision: true, order: { select: { number: true } } } }))
  const concessions = await found('NcrConcession', (ids) => client.ncrConcession.findMany({ where: { id: { in: ids } }, select: { id: true, seq: true, ncr: { select: { number: true } } } }))
  const orderRequests = await found('PortalOrderRequest', (ids) => client.portalOrderRequest.findMany({ where: { id: { in: ids } }, select: { id: true, number: true } })) // owr-s1-r5-1
  const sampleOf = await sampleLabelsOf(client, null, [...approvals.values()].map((row) => ({ type: row.recordType, id: row.recordId })))

  /** The records whose label has a word of a language after the number; null: any other record (or it is no longer found). */
  const recordOf = (type: string, id: string): Words | null => {
    switch (type) {
      case 'SalesOrderLine': {
        const line = lines.get(id)
        return line ? counted(line.order.number, RECORD_WORDS.line, line.seq) : null
      }
      case 'SalesOrderAmendment': {
        const amendment = amendments.get(id)
        return amendment ? counted(amendment.order.number, RECORD_WORDS.revision, amendment.revision) : null
      }
      case 'NcrConcession': {
        const concession = concessions.get(id)
        return concession ? counted(concession.ncr.number, RECORD_WORDS.concession, concession.seq) : null
      }
      // owr-s1-r5-1: a Draft or Sent order by its number once Sent, else "Draft order" in the reader's language (the adapter's label,
      // platform/approvals-out/order-request.ts) — never the language it was asked in.
      case 'PortalOrderRequest': {
        const request = orderRequests.get(id)
        return request ? (request.number ? sameWords(request.number) : { it: RECORD_WORDS.draftOrder.it, en: RECORD_WORDS.draftOrder.en }) : null
      }
      default:
        return null
    }
  }

  const labels = new Map<string, Words>()
  for (const task of asked) {
    const approval = approvals.get(task.recordId)
    if (!approval) continue
    const name = APPROVAL_KINDS[approval.kind as ApprovalKind].name
    const rest = approvalRestOf(task.recordLabel, name)
    if (rest === null) continue
    labels.set(task.id, approvalWords(name, rest === '' ? null : (recordOf(approval.recordType, approval.recordId) ?? sampleOf(approval.recordType, approval.recordId) ?? sameWords(rest))))
  }
  return labels
}
