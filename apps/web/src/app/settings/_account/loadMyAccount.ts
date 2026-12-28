import 'server-only'
import { currentWebProfile } from '@/lib/workspaces/server'

/** What the page shows of the person. The rest (sign-ins, two-step, alerts) is read by the browser: its sign-in belongs to the API. */
export interface Me {
  name: string; email: string; photo: string; hasPassword: boolean; quietFrom: string; quietTo: string
  /** Kept, but nothing reads them. */
  phone: string; language: string; dateFormat: string; timezone: string; workFrom: string; workTo: string; weekStart: number | null
}
export async function loadMyAccount(): Promise<Me | null> {
  try {
    const u = await currentWebProfile()
    return u && {
      name: u.displayName ?? '', email: u.email ?? '', photo: u.avatarUrl ?? '', hasPassword: !!u.passwordHash, quietFrom: u.quietHoursStart ?? '', quietTo: u.quietHoursEnd ?? '',
      phone: u.phone ?? '', language: u.language ?? '', dateFormat: u.dateFormat ?? '', timezone: u.timezone ?? '', workFrom: u.workingHoursStart ?? '', workTo: u.workingHoursEnd ?? '', weekStart: u.weekStart ?? null,
    }
  } catch (error) { console.error('[settings] my account could not be read:', error); return null }
}
