import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CameraScan } from './CameraScan'
import {
  CAMERA_PROBLEM_TONE,
  cameraAccept,
  cameraAfterRead,
  cameraCanRetry,
  cameraProblem,
  cameraSupport,
  readCameraEnv,
} from './cameraScanModel'
import { nativeBarcodeScanner } from './nativeBarcodeScanner'

/** ISR v2 CameraScan — boards I28, I47, S07PPhoneCount; states I33ReceiveStates. */
const named = (name: string) => Object.assign(new Error(name), { name })

describe('cameraScanModel', () => {
  it('reads what the browser offers; on the server nothing', () => {
    expect(readCameraEnv({})).toEqual({ hasCamera: false, hasBarcodeDetector: false })
    expect(readCameraEnv({ navigator: { mediaDevices: { getUserMedia: () => {} } }, BarcodeDetector: class {} })).toEqual({ hasCamera: true, hasBarcodeDetector: true })
  })
  it('needs camera access, and a reader: the injected one or BarcodeDetector', () => {
    expect(cameraSupport({ hasCamera: false, hasBarcodeDetector: true }, true)).toBe('unsupported')
    expect(cameraSupport({ hasCamera: true, hasBarcodeDetector: false }, false)).toBe('unsupported') // iPhone Safari
    expect(cameraSupport({ hasCamera: true, hasBarcodeDetector: false }, true)).toBeNull() // ZXing injected
    expect(cameraSupport({ hasCamera: true, hasBarcodeDetector: true }, false)).toBeNull()
  })
  it('names the problem from the error', () => {
    expect(cameraProblem(named('NotAllowedError'))).toBe('denied')
    expect(cameraProblem(named('SecurityError'))).toBe('denied')
    expect(cameraProblem(named('NotFoundError'))).toBe('missing')
    expect(cameraProblem(named('OverconstrainedError'))).toBe('missing')
    expect(cameraProblem(named('NotSupportedError'))).toBe('unsupported')
    expect(cameraProblem(named('NotReadableError'))).toBe('failed')
    expect(cameraProblem('boom')).toBe('failed')
    expect(CAMERA_PROBLEM_TONE).toEqual({ denied: 'warning', unsupported: 'info', missing: 'warning', failed: 'danger' })
    expect(cameraCanRetry('failed')).toBe(true)
    expect(cameraCanRetry('denied')).toBe(false)
  })
  it('accepts a trimmed code once per 1.5 s, refuses short ones', () => {
    expect(cameraAccept(null, '  GALE-JKT-BLK-L ', 0, 3)).toBe('GALE-JKT-BLK-L')
    expect(cameraAccept(null, 'AB', 0, 3)).toBeNull()
    expect(cameraAccept({ code: 'GALE-JKT-BLK-L', at: 0 }, 'GALE-JKT-BLK-L', 1000, 3)).toBeNull()
    expect(cameraAccept({ code: 'GALE-JKT-BLK-L', at: 0 }, 'GALE-JKT-BLK-L', 1600, 3)).toBe('GALE-JKT-BLK-L')
    expect(cameraAccept({ code: 'GALE-JKT-BLK-L', at: 0 }, 'GALE-JKT-BLK-M', 100, 3)).toBe('GALE-JKT-BLK-M')
  })
  it('one read closes; stayOpen keeps reading', () => {
    expect(cameraAfterRead(false)).toBe('close')
    expect(cameraAfterRead(true)).toBe('keep')
  })
  it('the native reader refuses a browser without BarcodeDetector (NotSupportedError → unsupported)', async () => {
    const err = await nativeBarcodeScanner().start({} as HTMLVideoElement, () => {}).catch((e: unknown) => e)
    expect(cameraProblem(err)).toBe('unsupported')
  })
})

describe('CameraScan markup', () => {
  it('closed: one 44 px button with the board words', () => {
    const html = render(h(CameraScan, { onScan: () => {} }))
    expect(html).toContain('Scan with the camera')
    expect(html).toContain('nds-camscan-trigger')
    expect(html).not.toContain('<video')
    expect(html).toContain('aria-live="polite"')
  })
  it('icon trigger: named by aria-label; none: no button', () => {
    expect(render(h(CameraScan, { onScan: () => {}, trigger: 'icon' }))).toContain('aria-label="Scan with the camera"')
    expect(render(h(CameraScan, { onScan: () => {}, trigger: 'none' }))).not.toContain('<button')
  })
  it('open: the card, Close, the picture with its aim, "Stays open between scans", the formats line', () => {
    const html = render(h(CameraScan, { onScan: () => {}, open: true, stayOpen: true }))
    expect(html).toContain('Camera scan')
    expect(html).toContain('aria-label="Close the camera"')
    expect(html).toContain('<video')
    expect(html).toContain('nds-floor-scan-aim')
    expect(html).toContain('Stays open between scans')
    expect(html).toContain('Starting the camera…')
    expect(html).toContain('Reads EAN-13/8, Code 128/39, QR and UPC labels that carry the SKU.')
    expect(render(h(CameraScan, { onScan: () => {}, open: true }))).not.toContain('Stays open between scans')
    expect(render(h(CameraScan, { onScan: () => {}, open: true, hint: null }))).not.toContain('Reads EAN-13/8')
  })
  it('a held trigger says why; labels translate', () => {
    expect(render(h(CameraScan, { onScan: () => {}, heldReason: 'Pick a line first' }))).toContain('Pick a line first')
    expect(render(h(CameraScan, { onScan: () => {}, labels: { open: 'Scansiona con la fotocamera' } }))).toContain('Scansiona con la fotocamera')
  })
})
