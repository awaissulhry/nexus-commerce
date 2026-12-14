/**
 * The browser's own barcode reader as a `CameraScanner` (ISR v2, 2026-12-14): `getUserMedia` (rear camera) into the
 * `<video>`, and the native `BarcodeDetector` on its frames. No dependency, so the design system can ship it; it is
 * `CameraScan`'s default reader and also fits `ScanInput camera`. Lifted from the web's phone receive page
 * (`MobileReceiveClient.tsx`). A browser without `BarcodeDetector` (iPhone Safari) gets a `NotSupportedError`; a host
 * that needs those browsers passes its ZXing scanner instead (the catalogue's `zxingCamera.ts`).
 */
import type { CameraScanner } from '../ScanInput'
import { CAMERA_BARCODE_FORMATS } from './cameraScanModel'

interface DetectedBarcode {
  rawValue?: string
}
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>
}
interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike
  getSupportedFormats?: () => Promise<string[]>
}

function notSupported(message: string): Error {
  const err = new Error(message)
  err.name = 'NotSupportedError'
  return err
}

export interface NativeScannerOptions {
  /** `BarcodeDetector` format names. Default the boards' EAN-13/8, Code 128/39, QR, UPC-A/E. */
  formats?: readonly string[]
  /** Time between reads, ms. Default 120. */
  intervalMs?: number
}

export function nativeBarcodeScanner({ formats = CAMERA_BARCODE_FORMATS, intervalMs = 120 }: NativeScannerOptions = {}): CameraScanner {
  return {
    async start(video, onCode) {
      const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector
      if (typeof Detector !== 'function') throw notSupported('BarcodeDetector is not available')
      if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') throw notSupported('No camera access')
      const supported = Detector.getSupportedFormats ? await Detector.getSupportedFormats().catch(() => [] as string[]) : []
      const wanted = supported.length > 0 ? formats.filter((f) => supported.includes(f)) : [...formats]
      const detector = new Detector(wanted.length > 0 ? { formats: wanted } : undefined)
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      let stopped = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const stop = () => {
        stopped = true
        clearTimeout(timer)
        stream.getTracks().forEach((t) => t.stop())
        if (video.srcObject === stream) video.srcObject = null
      }
      try {
        video.srcObject = stream
        video.setAttribute('playsinline', 'true')
        video.muted = true
        await video.play()
      } catch (err) {
        stop()
        throw err
      }
      const tick = async () => {
        if (stopped) return
        try {
          if (video.readyState >= 2) {
            const codes = await detector.detect(video)
            for (const c of codes) if (!stopped && c.rawValue) onCode(c.rawValue)
          }
        } catch {
          // A frame that cannot be read: try the next one.
        }
        if (!stopped) timer = setTimeout(tick, intervalMs)
      }
      void tick()
      return stop
    },
  }
}
