/** The words and rules of "Change your e-mail". Pure; the server checks everything again. */
export interface EmailChange { mailsOn: boolean; needsCode: boolean; open: { mail: string; until: string } | null }
export interface EmailForm { mail: string; password: string; code: string }

/** One address and nothing else, as the server reads it. */
const ADDRESS = /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\]+\.[^\s@,;:<>()[\]"\\]+$/
export function emailHeld(form: EmailForm, now: string, needsCode: boolean): string | null {
  const mail = form.mail.trim().toLowerCase()
  if (!mail) return 'Type the new e-mail first'
  if (!ADDRESS.test(mail)) return 'This is not an e-mail address yet'
  if (mail === now.trim().toLowerCase()) return 'This is your e-mail already'
  if (!form.password) return 'Type your password'
  return needsCode && form.code.length !== 6 ? 'Type the 6 numbers' : null
}
export const waitsWords = (open: EmailChange['open'], moment: (at: Date) => string): string =>
  open ? `You sign in with it. A link waits at ${open.mail} until ${moment(new Date(open.until))}.` : 'You sign in with it.'
