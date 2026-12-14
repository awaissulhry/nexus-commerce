/**
 * `CameraScan`'s words (ISR v2, 2026-12-14). English by default, copied from boards I28 (camera scan), I47 (scan button)
 * and I33ReceiveStates (camera denied / cannot scan); a host passes the words it translates.
 */
export interface CameraScanLabels {
  /** The button that opens the camera (board I47 aria-label). */
  open: string
  /** The open camera's heading (board I28). */
  title: string
  /** The close button's name (board I28). */
  close: string
  /** The tag on the picture when it stays open between reads (board I28). */
  staysOpen: string
  /** Over the picture while the camera starts. */
  starting: string
  /** Before the code just read: "Read:" (board I28 "Read: GALE-JKT-BLK-L"). */
  readLead: string
  /** What a screen reader hears after a read. */
  announce: (code: string) => string
  /** The line under the picture: what it reads (board I28). */
  formats: string
  /** The camera is refused (board I33 "Camera denied"). */
  deniedTitle: string
  deniedText: string
  /** The browser has no barcode reader or no camera access (board I33 "Camera cannot scan"). */
  unsupportedTitle: string
  unsupportedText: string
  /** No camera on the device (not on a board). */
  missingTitle: string
  missingText: string
  /** The camera did not start for another reason (not on a board). */
  failedTitle: string
  failedText: string
  /** Opens the camera again after a failure. */
  tryAgain: string
}

export const CAMERA_SCAN_LABELS: CameraScanLabels = {
  open: 'Scan with the camera',
  title: 'Camera scan',
  close: 'Close the camera',
  staysOpen: 'Stays open between scans',
  starting: 'Starting the camera…',
  readLead: 'Read:',
  announce: (code) => `Read ${code}`,
  formats: 'Reads EAN-13/8, Code 128/39, QR and UPC labels that carry the SKU. iPhone Safari cannot read barcodes: use a Bluetooth scanner there.',
  deniedTitle: 'The camera is blocked for this site',
  deniedText: 'Allow it in the browser settings, use a Bluetooth scanner, or type the SKU.',
  unsupportedTitle: 'This browser cannot read barcodes with the camera',
  unsupportedText: 'iPhone Safari has no barcode reader. Use a Bluetooth scanner or type the SKU.',
  missingTitle: 'No camera found on this device',
  missingText: 'Use a Bluetooth scanner or type the SKU.',
  failedTitle: 'The camera did not start',
  failedText: 'Another app may be using it. Try again, use a Bluetooth scanner, or type the SKU.',
  tryAgain: 'Try again',
}
