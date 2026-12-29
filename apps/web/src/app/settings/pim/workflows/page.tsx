import WorkflowsClient from './WorkflowsClient'

/** Everything is read in the browser: the session cookie lives on the API's address. */
export default function WorkflowsPage() {
  return <WorkflowsClient />
}
