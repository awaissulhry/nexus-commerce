import { EXCEPTION_REFUSALS } from '@nexus/factory-domain/shipping/exceptions/rules'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OverrideWarning } from '../../../../lib/window-shell/override'
import { words, type DepthAbilities, type Read, type Words } from '../queue/shared/depth'
import type { Pod, ShipmentProblems } from './api'

/**
 * Tracking & delivery in depth, pure (SCR-597; design sh-pod "W2b stores signer, time and image (LOG-065)", sh-track "no
 * event for 3 days: a warning line (W2b task, LOG-063)"): the proof of delivery's view model, what may still be typed (each
 * part once), the image's type and size, the tracking problems and Resolve.
 */

export { EXCEPTION_REFUSALS }
/** The image the proof takes: a photo or a scan (PDF), at most 15 MB. */
export const POD_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const
export const POD_MAX_BYTES = 15 * 1024 * 1024
export const NOTE_MAX = 500

export type DeliveryDialog =
  | null
  // owr-b-68 (BLOCKS D49): `replace` — "Replace…": every part may be typed again; a part already set is replaced with a reason
  | { readonly kind: 'pod'; readonly signedBy: string; readonly signedAt: string | null; readonly file: { readonly name: string; readonly type: string; readonly size: number } | null; readonly replace?: boolean }
  | { readonly kind: 'resolve'; readonly problemId: string; readonly note: string }

export interface DeliveryModel {
  readonly pod: Read<Pod>
  readonly problems: Read<ShipmentProblems>
  readonly can: Pick<DepthAbilities, 'manage' | 'readFiles' | 'uploadFiles'>
  /** What the record's tracking read says beside the proof: the carrier's expected day, when it came back. */
  readonly facts: { readonly expectedAt: string | null; readonly returnedAt: string | null }
  readonly dialog: DeliveryDialog
  readonly busy: boolean
  readonly problem: Words | null
  readonly done: Words | null
  /** owr-b-68 (BLOCKS D49): "Do it anyway…" is open with the API's warnings (replacing a part already set); absent: closed. */
  readonly anyway?: readonly OverrideWarning[] | null
}

export interface DeliveryActions {
  onRetry?: () => void
  onDialog?: (dialog: DeliveryDialog) => void
  /** The picked image (the container keeps the File; the model only its name, type and size). */
  onPick?: (file: File | null) => void
  onRecord?: () => void
  onDownload?: () => void
  onResolve?: () => void
  /** owr-b-68 (D49): the proof sent again with the reason; and "Do it anyway…" closed. */
  onAnyway?: (override: OverrideInput) => void
  onAnywayClose?: () => void
}

/** What the proof still lacks, part by part (each is set once). */
export function openParts(pod: Pod): { signer: boolean; time: boolean; image: boolean } {
  return { signer: !pod.pod?.signedBy, time: !pod.pod?.signedAt, image: !pod.pod?.file }
}

/** The parts the dialog lets type: the open ones; "Replace…" (owr-b-68, D49) every part. */
export const partsOf = (pod: Pod, replace: boolean): { signer: boolean; time: boolean; image: boolean } => (replace ? { signer: true, time: true, image: true } : openParts(pod))

/** owr-b-68 (BLOCKS D49): "Replace…" is offered — the API allows it (`mayReplace`) and a part is set already. */
export const replaceOffered = (pod: Pod): boolean => pod.mayReplace === true && Boolean(pod.pod?.signedBy || pod.pod?.signedAt || pod.pod?.file)

/** Why "Replace…" is held (null: it may open). */
export function replaceHeld(can: DeliveryModel['can'], busy: boolean): Words | null {
  if (!can.manage) return words('pod.held.noManage')
  if (busy) return words('pod.held.busy')
  return null
}

/** The parts a "Record" or "Replace" sends: typed, and (replacing) different from what is set. */
export function podPartsSent(dialog: Extract<DeliveryDialog, { kind: 'pod' }>, pod: Pod): { signedBy?: string; signedAt?: string } {
  const parts = partsOf(pod, dialog.replace === true)
  const signer = parts.signer ? dialog.signedBy.trim() : ''
  const signedAt = parts.time && dialog.signedAt ? new Date(dialog.signedAt).toISOString() : null
  const setAt = pod.pod?.signedAt ?? null
  return {
    ...(signer !== '' && signer !== (pod.pod?.signedBy ?? '') ? { signedBy: signer } : {}),
    ...(signedAt && (setAt === null || Date.parse(signedAt) !== Date.parse(setAt)) ? { signedAt } : {}),
  }
}

/** Why "Record the proof" is held (null: a part may still be typed). */
export function recordHeld(pod: Pod, can: DeliveryModel['can'], busy: boolean): Words | null {
  if (pod.recordHeld === 'NO_RIGHT' || !can.manage) return words('pod.held.noManage')
  if (pod.recordHeld === 'NOT_DELIVERED') return words('pod.held.notDelivered')
  if (pod.recordHeld === 'KEPT') return words('pod.held.kept')
  if (busy) return words('pod.held.busy')
  return null
}

/** What stops the dialog: at least one part, the signer's length, the time after the goods left and not in the future, the file. */
export function podProblem(dialog: Extract<DeliveryDialog, { kind: 'pod' }>, pod: Pod, can: DeliveryModel['can'], now: Date = new Date()): Words | null {
  const parts = partsOf(pod, dialog.replace === true)
  const signer = parts.signer ? dialog.signedBy.trim() : ''
  const time = parts.time ? dialog.signedAt : null
  const file = parts.image ? dialog.file : null
  const sent = podPartsSent(dialog, pod)
  if (!sent.signedBy && !sent.signedAt && !file) return words('pod.form.nothing')
  if (signer.length > pod.signerMax) return words('pod.form.signerLong', { max: pod.signerMax })
  if (/[\r\n]/.test(signer)) return words('pod.form.oneLine')
  if (time) {
    const at = Date.parse(time)
    if (!Number.isFinite(at)) return words('pod.form.when')
    if (at > now.getTime() + 5 * 60_000) return words('pod.form.future')
    if (pod.shipment.shippedAt && at < Date.parse(pod.shipment.shippedAt)) return words('pod.form.beforeLeft')
  }
  if (file) {
    if (!can.uploadFiles) return words('pod.form.noUpload')
    if (!(POD_TYPES as readonly string[]).includes(file.type)) return words('pod.form.type')
    if (file.size > POD_MAX_BYTES) return words('pod.form.size')
  }
  return null
}

/** Why "Download" of the proof is held. */
export function downloadHeld(pod: Pod, can: DeliveryModel['can'], busy: boolean): Words | null {
  if (!pod.pod?.file) return words('pod.held.noImage')
  if (!can.readFiles) return words('pod.held.noFiles')
  if (busy) return words('pod.held.busy')
  return null
}

/** Why "Resolve" of a problem is held. */
export function resolveHeld(problem: ShipmentProblems['problems'][number], can: DeliveryModel['can'], busy: boolean): Words | null {
  if (problem.resolvedAt) return words('problems.held.resolved')
  if (!can.manage) return words('pod.held.noManage')
  if (busy) return words('pod.held.busy')
  return null
}

export const PROBLEM_TONE = { DELAYED: 'warning', ADDRESS_PROBLEM: 'danger', FAILED_DELIVERY: 'danger', NO_SCAN: 'warning' } as const
