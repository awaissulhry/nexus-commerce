import TerminologyClient from './TerminologyClient'

/** The word list. Everything is read in the browser: the session cookie lives on the API's address. */
export default function WordListPage() {
  return <TerminologyClient />
}
