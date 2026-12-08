import { pageTitle } from '../../../lib/i18n/page-title'
import { cookies } from 'next/headers'
import { TENANT_COOKIE } from '../_auth/auth-model'
import { OfficeAuth } from '../_auth/OfficeAuth'

export const generateMetadata = pageTitle('titles:auth.resetYourPassword')

/** `/forgot-password` — a reset link by email (SCR-001, PLT-070). */
export default async function ForgotPasswordPage() {
  return <OfficeAuth start="forgot" company={(await cookies()).get(TENANT_COOKIE)?.value ?? ''} />
}
