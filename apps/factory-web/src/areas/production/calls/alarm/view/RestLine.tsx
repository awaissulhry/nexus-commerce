'use client'

import { createPortal } from 'react-dom'
import { useT } from '../../../../../lib/i18n/provider'
import '../hurt-screen.css'

/** Right after "I am coming" the taps of hands that go on are lost (../use-stray.ts rest): who taps on purpose reads that it is one moment. */
export function RestLine() {
  const t = useT('office-hurt-alarm')
  return createPortal(
    <p className="fw-hurt-rest" role="status">
      {t('coming.rest')}
    </p>,
    document.body,
  )
}
