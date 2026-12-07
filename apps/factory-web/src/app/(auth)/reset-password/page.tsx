import type { Metadata } from 'next'
import { pageTitle } from '../../../lib/i18n/page-title'
import { OfficeAuth } from '../_auth/OfficeAuth'

const title = pageTitle('titles:auth.chooseANewPassword')

export async function generateMetadata(): Promise<Metadata> {
  return { ...(await title()), referrer: 'no-referrer' }
}

/** `/reset-password#token=…` — the address in the reset mail (the API's `auth.link('/reset-password', …)`). */
export default function ResetPasswordPage() {
  return <OfficeAuth start="reset" />
}
