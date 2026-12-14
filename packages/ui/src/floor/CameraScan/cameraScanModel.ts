/**
 * CameraScan's rules (ISR v2, 2026-12-14; boards I28, I47, S07PPhoneCount, states I33ReceiveStates). Framework-free.
 *
 * - **Can this browser scan?** It needs camera access (`navigator.mediaDevices.getUserMedia`, which only a secure page
 *   has) and a barcode reader: the host's injected `CameraScanner` (ZXing in Nexus) or the browser's own
 *   `BarcodeDetector` (Chrome / Edge on Android; iPhone Safari has none).
 * - **Why did the camera not start?** The error's name: refused by the person or the site → `denied`; no camera →
 *   `missing`; no reader → `unsupported`; anything else (in use by another app, aborted) → `failed`.
 * - **A read**: trimmed, at least `minLength` characters, and the same code within 1.5 s counts once (a steady label is
 *   read many times a second).
 */
import { CAMERA_REPEAT_MS, isCameraRepeat } from '../scanWedge'

/** The codes the boards name (I28): EAN-13/8, Code 128/39, QR and UPC. `BarcodeDetector` format names. */
export const CAMERA_BARCODE_FORMATS = ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'upc_a', 'upc_e'] as const

export type CameraProblem = 'denied' | 'unsupported' | 'missing' | 'failed'
export type CameraScanPhase = 'closed' | 'starting' | 'open'

export interface CameraEnv {
  /** `navigator.mediaDevices.getUserMedia` exists (a secure page on a browser with camera access). */
  hasCamera: boolean
  /** The browser's `BarcodeDetector` exists. */
  hasBarcodeDetector: boolean
}

/** What this browser offers; read in the browser only (on the server both are false). */
export function readCameraEnv(g: unknown = globalThis): CameraEnv {
  const w = g as { navigator?: { mediaDevices?: { getUserMedia?: unknown } }; BarcodeDetector?: unknown }
  return {
    hasCamera: typeof w.navigator?.mediaDevices?.getUserMedia === 'function',
    hasBarcodeDetector: typeof w.BarcodeDetector === 'function',
  }
}

/** Null when the camera may open; else why not. `injected`: the host passed its own reader (it needs only the camera). */
export function cameraSupport(env: CameraEnv, injected: boolean): CameraProblem | null {
  if (!env.hasCamera) return 'unsupported'
  if (!injected && !env.hasBarcodeDetector) return 'unsupported'
  return null
}

const DENIED = new Set(['NotAllowedError', 'PermissionDeniedError', 'SecurityError'])
const MISSING = new Set(['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError', 'ConstraintNotSatisfiedError'])
const UNSUPPORTED = new Set(['NotSupportedError', 'TypeError'])

/** The kind of problem behind a camera start error (a `DOMException` or anything with a `name`). */
export function cameraProblem(err: unknown): CameraProblem {
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : ''
  if (DENIED.has(name)) return 'denied'
  if (MISSING.has(name)) return 'missing'
  if (UNSUPPORTED.has(name)) return 'unsupported'
  return 'failed'
}

/** The banner tone of each problem (board I33: denied = warning, cannot scan = info). */
export const CAMERA_PROBLEM_TONE: Record<CameraProblem, 'warning' | 'info' | 'danger'> = {
  denied: 'warning',
  unsupported: 'info',
  missing: 'warning',
  failed: 'danger',
}

/** Whether a Try again button helps: only when the cause may pass (another app had the camera). */
export function cameraCanRetry(problem: CameraProblem): boolean {
  return problem === 'failed'
}

export interface CameraRead {
  code: string
  at: number
}

/** A raw read → the code to accept, or null (too short, or the same code again within `windowMs`). */
export function cameraAccept(last: CameraRead | null, raw: string, at: number, minLength: number, windowMs = CAMERA_REPEAT_MS): string | null {
  const code = raw.trim()
  if (code.length < minLength) return null
  if (isCameraRepeat(last, code, at, windowMs)) return null
  return code
}

/** After an accepted read: close the camera (one read), or keep it open (`stayOpen`, board I28). */
export function cameraAfterRead(stayOpen: boolean): 'close' | 'keep' {
  return stayOpen ? 'keep' : 'close'
}
