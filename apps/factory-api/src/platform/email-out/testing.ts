import type { Gateway } from '../gateway/gateway'
import { FakeSes } from '../../adapters/ses/fake'
import { sesMailAdapter } from '../../adapters/ses/ses'
import { createEmailRuntime, useEmail } from './service'

/**
 * For a test whose QR codes carry the factory web's address (processEmail().webOrigin): an e-mail runtime with that address, so the
 * test needs no process environment. It sends nothing. Afterwards: useEmail(undefined).
 */
export function useTestWebOrigin(webOrigin = 'http://localhost:3700'): void {
  const neverSes = sesMailAdapter({
    clientFor: () => {
      throw new Error('This test sends no mail.')
    },
  })
  useEmail(createEmailRuntime({ gateway: {} as Gateway, fake: new FakeSes(), webOrigin, ses: neverSes }))
}
