import { DomainError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { FROZEN_PROOFS_ACTION, frozenProofs, PROOF_RECORD_TYPE, proofSendBlockers } from '@nexus/factory-domain/sales/quote-proofs/rules'
import type { SendCheck } from '@nexus/factory-domain/sales/quotes/send'
import type { CommandTools } from '../../../core/command'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { SAME_FILE_KNOWN } from '@nexus/factory-domain/approvals-out/rules'
import { CHAT_DOOR_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { retainFilesInCommand } from '../../../platform/files/files'
import { passKnownContent, strictestWord } from '../../../platform/files/known-content'
import { addYears, FISCAL_RETENTION_YEARS } from '../../../platform/files/rules'
import type { Reader } from '../quotes/store'
import { factsOf, proofFilesOf } from './store'

/**
 * The send and the proofs (B-W2b-165; SAL-199; quotes/send.ts calls both): the proofs go with the version and are frozen
 * with it.
 *
 *   proofSendChecks       what the Send dialog and the send check: a proof still uploading, being checked or refused
 *                         blocks the send (PROOF_NOT_READY, one per proof, in words). One whose content the factory knows from
 *                         another customer's record asks for a tick, or stays (../../../platform/files/known-content.ts).
 *   freezeProofsInCommand INSIDE the send's command, after the version is SENT (the version row is locked by that update,
 *                         so no proof changes meanwhile): the checks again, then each proof's current version shared
 *                         with the customer (portal and links of the quote's party: what the accept page lists) and kept
 *                         as long as the quote's PDF (ten years: the fiscal archive's, c.c. art. 2220); one audit row
 *                         on the version names the frozen proofs (name, SHA-256, version). Nothing to freeze: nothing
 *                         written.
 */

/** Who sends the quote, and to whom: what its proofs show is asked about before the press (platform/files/known-content.ts). */
export interface ProofSender {
  readonly actor: Actor
  readonly writerId: string
  readonly partyId: string
  readonly override?: OverrideInput | null | undefined
}

export async function proofSendChecks(db: Reader, versionId: string, sender?: ProofSender): Promise<SendCheck[]> {
  const facts = (await proofFilesOf(db, [versionId])).map(factsOf)
  const check = (code: SendCheck['code'], path: string, message: string, over: Partial<SendCheck> = {}): SendCheck => ({ code, severity: 'BLOCKS', path, message, lineId: null, size: null, ...over })
  const blockers = proofSendBlockers(facts).map((blocker) => check('PROOF_NOT_READY', `proofs/${blocker.fileId}`, blocker.message))
  if (blockers.length > 0 || !sender) return blockers
  const word = await strictestWord(db, sender.actor, frozenProofs(facts).map((fact) => fact.row), sender)
  if (word === 'GOES') return []
  if (word === 'STAYS') return [check('SAME_FILE_HERE', 'proofs', CHAT_DOOR_WORDS.SAME_FILE_HERE.office.en)]
  return [check(SAME_FILE_KNOWN, 'proofs', CHAT_DOOR_WORDS.SAME_FILE_ASK.office.en, { overridable: true, ...(sender.override?.codes.includes(SAME_FILE_KNOWN) ? { severity: 'WARNING' as const } : {}) })]
}

export interface FreezeTarget {
  readonly companyId: string
  readonly partyId: string
  readonly number: string
  readonly versionId: string
  readonly revision: number
}

export async function freezeProofsInCommand(tools: Pick<CommandTools, 'tx' | 'audit' | 'now' | 'context' | 'overridden'>, target: FreezeTarget, override?: OverrideInput | null): Promise<string[]> {
  const { tx, now } = tools
  const rows = await proofFilesOf(tx, [target.versionId])
  if (rows.length === 0) return []
  const facts = rows.map(factsOf)
  const blockers = proofSendBlockers(facts)
  if (blockers.length > 0) {
    throw new DomainError('conflict', `The quote cannot be sent yet. ${blockers.map((blocker) => blocker.message).join(' ')}`, blockers.map((blocker) => ({ path: `proofs/${blocker.fileId}`, message: blocker.message })), { en: `The quote cannot be sent yet. ${blockers.map((blocker) => blocker.message).join(' ')}`, it: 'L’offerta non si può ancora inviare: la finestra dell’invio dice che cosa manca.' })
  }
  const frozen = frozenProofs(facts).map((fact) => fact.row)
  if (frozen.length === 0) return []
  await passKnownContent(tools, frozen, target.partyId, override)
  for (const row of frozen) {
    await tx.storedFile.update({ where: { id: row.id }, data: { visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: target.partyId, floorSiteId: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({
      action: 'files.setVisibility',
      recordType: 'StoredFile',
      recordId: row.id,
      companyId: row.companyId,
      before: { visibility: row.visibility, partyId: row.partyId },
      after: { visibility: ['OFFICE', 'PARTNER', 'LINK'], partyId: target.partyId },
      reason: `Proof sent with quote ${target.number} version ${target.revision}`,
    })
  }
  const ids = frozen.map((row) => row.id)
  await retainFilesInCommand(tools, ids, addYears(now, FISCAL_RETENTION_YEARS), `Proof sent with quote ${target.number} version ${target.revision}: kept with the quote's PDF`)
  tools.audit({
    action: FROZEN_PROOFS_ACTION,
    recordType: PROOF_RECORD_TYPE,
    recordId: target.versionId,
    companyId: target.companyId,
    after: { versionId: target.versionId, revision: target.revision, at: toUtcIso(now), proofs: frozen.map((row) => ({ fileId: row.id, name: row.originalName, sha256: row.sha256, versionNo: row.versionNo, sizeBytes: row.sizeBytes, contentType: row.contentType })) },
  })
  return ids
}
