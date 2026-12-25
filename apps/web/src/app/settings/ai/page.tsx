import { Suspense } from 'react'
import { AiPage } from './AiPage'

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function AiSettingsPage() {
  return <Suspense><AiPage /></Suspense>
}
