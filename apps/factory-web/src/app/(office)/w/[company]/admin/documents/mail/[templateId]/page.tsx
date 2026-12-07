import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { MailTemplateEditorPage } from '../../../../../../../../areas/admin/documents/template-editor/MailTemplateEditorPage'

export const generateMetadata = officeTitle('titles:office.admin.eMailTemplate')

/** Admin › Documents & numbering › an e-mail template's version (SCR-633, B-W2b-432: the words, the preview with made-up values). */
export default async function Page({ params }: { params: Promise<{ templateId: string }> }) {
  const { templateId } = await params
  return (
    <Suspense>
      <MailTemplateEditorPage templateId={decodeURIComponent(templateId)} />
    </Suspense>
  )
}
