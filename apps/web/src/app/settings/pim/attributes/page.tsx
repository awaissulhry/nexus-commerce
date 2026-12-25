import AttributesClient from './AttributesClient'

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function AttributesPage() {
  return <AttributesClient />
}
