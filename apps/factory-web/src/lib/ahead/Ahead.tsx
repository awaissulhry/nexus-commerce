import { requestLocale } from '../i18n/server'
import { AheadFiles } from './AheadFiles'
import { filesBehind, type BEHIND } from './files-of'

/** Stands on a sign-in page (AheadFiles.tsx). `door`: which first page stands behind it. */
export async function Ahead({ door }: { readonly door: keyof typeof BEHIND }) {
  return <AheadFiles files={await filesBehind(door, await requestLocale())} />
}
