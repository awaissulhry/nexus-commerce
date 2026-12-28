/** The camera as a scanner: ZXing (also for a browser without a bar code reader of its own, as on an iPhone). It loads only when the camera opens. */
import type { CameraScanner } from '@/design-system/floor'

export const camera: CameraScanner = {
  async start(video, onCode) {
    const { BrowserMultiFormatReader } = await import('@zxing/browser')
    const controls = await new BrowserMultiFormatReader().decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video, (result) => { if (result) onCode(result.getText()) })
    return () => controls.stop()
  },
}
