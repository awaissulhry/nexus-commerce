import { expect, type Page } from '@playwright/test'
import { answerOf, dialog, pdf, press } from './ui'
import { words } from './words'

const P = words('products')

/**
 * owr-s4-30 (since owr-s4-11 / owr-s4-14c, the product's Compliance tab as the design: the checks, the certificates, the documents, the
 * label template and the tracing sit in the closed "More" card — "Closed to keep the page short"): open it before working in it.
 */
export async function openMore(page: Page): Promise<void> {
  const details = page.getByRole('region', { name: 'More', exact: true }).locator('details').first()
  await details.waitFor({ state: 'attached' })
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await press(details.locator('summary').first())
  await expect.poll(() => details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true)
}

/** The signed declaration of conformity and the leaflet, in Italian and English, on the Papers tab that is open (its \"More\" card too): each file that is not there yet. */
export async function fileSignedPapers(page: Page, code: string): Promise<void> {
  for (const table of ['EU declaration of conformity (signed)', 'User information leaflet']) {
    await expect(page.getByRole('table', { name: table })).toBeVisible()
    for (const language of ['IT', 'EN']) {
      const upload = page.getByRole('table', { name: table }).getByRole('button', { name: `Upload the ${language} file` })
      if ((await upload.count()) === 0) continue
      await press(upload)
      const form = dialog(page)
      await form.locator('input[type="file"]').setInputFiles(pdf(`${table} ${language} ${code} rev 1`))
      // A paper counts at once: it is ticked as the signed one first.
      await form.getByRole('checkbox', { name: /^This is the signed one/ }).check()
      await answerOf(page, 'POST', /\/compliance\/documents\/[0-9a-f-]+\/files\/[0-9a-f-]+\/complete$/, () => press(form.getByRole('button', { name: 'Upload', exact: true })))
      await expect(page.getByText(P('notice.uploaded')).first()).toBeVisible()
    }
  }
}
