import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { StatementPdf } from '../../../../../../../../areas/people/piecerates/statement/StatementPdf'

export const generateMetadata = officeTitle('titles:office.people.workerStatement')

/** People › Piece rates › Worker statement (a new tab: the PDF the API makes; each opening is recorded). */
export default async function PeopleStatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <StatementPdf statementId={id} />
}
