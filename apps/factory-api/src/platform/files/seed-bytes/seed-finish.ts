import { command, type CommandCaller } from '../../../core/command'
import { makeInvoiceFiles } from '../../../modules/invoicing/invoice-files'
import { askApproval, markWithdrawn, recheck, taskInCommand, type Requester } from '../../approvals/engine'
import { kindOf } from '../../approvals/kinds'
import { TASK_COLUMNS } from '../../approvals/store'
import type { FilesRuntime } from '../service'

/**
 * FR-14 (fix round 2026-12-21; R4 rows C and F): the seed's last steps that need the app's own code — the seeds write rows only
 * (packages/factory-db seed/*.ts, seed-proto/*.ts), so two things in them cannot tell the truth by themselves:
 *
 *   invoice files    an issued seeded invoice names no XML and no PDF (or only a made-up XML): makeSeedInvoiceFiles makes them
 *                    with the app's own makeInvoiceFiles (modules/invoicing/invoice-files.ts, imported, never changed here), as
 *                    the worker's invoicing.files job does after invoice.issued (which a seed never emits). makeInvoiceFiles
 *                    refuses an invoice whose XML would not total what the invoice says: that invoice is named, never forced.
 *   approvals        a seeded PENDING request carries a made-up fingerprint (the seed cannot read the kind's snapshot), so
 *                    Approvals shows every one "Changed since it was asked". reaskSeedApprovals takes each such request back
 *                    as the system and asks again with askApproval (platform/approvals/engine.ts) — the same subject, the same
 *                    person asking, the same approver role, the request's own words — so its fingerprint and facts are the
 *                    app's. A subject that no longer waits for a yes (the kind says it is held) or is gone: the request is
 *                    taken back as the system, as the engine does when a subject goes away, and not asked again. A request
 *                    whose fingerprint is the app's already is left as it is: a second run changes nothing.
 *
 * Who runs them: `npm run seed:files -w @nexus/factory-api` (cli.ts) makes the invoice files after a seed, on a local test
 * server; `npm run seed:finish -w @nexus/factory-api` (finish-cli.ts) does both, on a PRACTICE COPY only (the data pack in it),
 * after the pack (apply-pack's counts compare first: the requests asked again and the pack's invoice files are new rows). The
 * PostgreSQL tests' harness never runs either: the base seed's rows stay as written there (PO2's request among them).
 */

export interface SeedInvoiceFilesOutcome {
  /** The invoices whose files were made now (their ids). */
  readonly made: readonly string[]
  /** The invoices whose files could not be made, with the reason (a seed whose numbers do not add up). */
  readonly failed: readonly { readonly invoiceId: string; readonly number: string | null; readonly why: string }[]
}

/** Makes the XML and PDF of every issued invoice of the caller's tenant that lacks one (makeInvoiceFiles: idempotent). */
export async function makeSeedInvoiceFiles(runtime: FilesRuntime, caller: CommandCaller): Promise<SeedInvoiceFilesOutcome> {
  const invoices = await caller.withClient((client) =>
    client.invoice.findMany({ where: { status: { not: 'DRAFT' }, OR: [{ xmlFileId: null }, { pdfFileId: null }] }, select: { id: true, number: true }, orderBy: { id: 'asc' } }),
  )
  const made: string[] = []
  const failed: { invoiceId: string; number: string | null; why: string }[] = []
  for (const invoice of invoices) {
    try {
      await makeInvoiceFiles(runtime, caller, invoice.id)
      made.push(invoice.id)
    } catch (error) {
      failed.push({ invoiceId: invoice.id, number: invoice.number, why: (error as Error).message })
    }
  }
  return { made, failed }
}

export interface SeedApprovalsOutcome {
  /** PENDING requests whose fingerprint is the app's already: left as they are. */
  readonly current: number
  /** Requests taken back and asked again: the old request's id, the new one's, the kind. */
  readonly askedAgain: readonly { readonly from: string; readonly to: string; readonly kind: string }[]
  /** Requests taken back and not asked again: the subject no longer waits for a yes, or is gone. */
  readonly withdrawn: readonly { readonly taskId: string; readonly kind: string; readonly why: string }[]
  /** Requests left PENDING as they were, with the reason (nothing written for them). */
  readonly left: readonly { readonly taskId: string; readonly kind: string; readonly why: string }[]
}

const ASKED_AGAIN_WORDS = 'Asked again by the system with the record as it is now (practice data).'

/** Every PENDING request of the caller's tenant (a system caller) whose fingerprint is not the app's: taken back and asked again. */
export async function reaskSeedApprovals(caller: CommandCaller): Promise<SeedApprovalsOutcome> {
  const pending = await caller.withClient((client) => client.approvalTask.findMany({ where: { status: 'PENDING' }, select: TASK_COLUMNS, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }] }))
  let current = 0
  const askedAgain: { from: string; to: string; kind: string }[] = []
  const withdrawn: { taskId: string; kind: string; why: string }[] = []
  const left: { taskId: string; kind: string; why: string }[] = []
  for (const task of pending) {
    const state = await caller.withClient((client) => recheck(client, task))
    if (state.state === 'CURRENT') {
      current += 1
      continue
    }
    if (state.state === 'UNKNOWN_KIND') {
      left.push({ taskId: task.id, kind: task.kind, why: 'Its kind is not one the app knows.' })
      continue
    }
    // The person who asked, as askApproval takes it; the approver role (askApproval's whenNoRule: the seed's rules are off).
    const requester: Requester | null = task.requestedById ? { userId: task.requestedById } : task.requestedByWorkerId && task.siteId ? { workerId: task.requestedByWorkerId, siteId: task.siteId } : null
    if (state.state === 'CHANGED' && (!requester || !task.approverRoleId)) {
      left.push({ taskId: task.id, kind: task.kind, why: requester ? 'It names one approver, not a role: it cannot be asked again the same way.' : 'It names nobody who asked.' })
      continue
    }
    try {
      const { result } = await command(
        caller,
        { name: 'approvals.request', input: { taskId: task.id, decision: 'WITHDRAW', reason: 'seed-finish' }, record: { type: 'ApprovalTask', id: task.id, expectedVersion: task.version } },
        async (tools) => {
          const row = await taskInCommand(tools.tx, task.id)
          if (row.status !== 'PENDING') return { outcome: 'decided' as const }
          const kind = kindOf(row.kind)!
          const subject = await kind.read(tools.tx, row.recordId)
          if (!subject || subject.held) {
            const why = subject?.held ?? 'The record it was asked about is gone.'
            await markWithdrawn(tools, row, null, why.slice(0, 4000))
            return { outcome: 'withdrawn' as const, why }
          }
          const asked = await tools.tx.approvalEvent.findFirst({ where: { taskId: row.id, action: 'REQUESTED' }, orderBy: { at: 'asc' }, select: { words: true } })
          await markWithdrawn(tools, row, null, ASKED_AGAIN_WORDS)
          const outcome = await askApproval(tools, { kind: kind.kind, recordId: row.recordId, requester: requester!, note: asked?.words ?? null, whenNoRule: { approverRoleId: row.approverRoleId!, requireStepUp: row.requireStepUp } })
          if (!outcome.asked) throw new Error('No approver was named: nothing was asked.')
          return { outcome: 'asked' as const, taskId: outcome.taskId }
        },
      )
      if (result.outcome === 'asked') askedAgain.push({ from: task.id, to: result.taskId, kind: task.kind })
      else if (result.outcome === 'withdrawn') withdrawn.push({ taskId: task.id, kind: task.kind, why: result.why })
      else left.push({ taskId: task.id, kind: task.kind, why: 'Decided meanwhile.' })
    } catch (error) {
      left.push({ taskId: task.id, kind: task.kind, why: (error as Error).message })
    }
  }
  return { current, askedAgain, withdrawn, left }
}
