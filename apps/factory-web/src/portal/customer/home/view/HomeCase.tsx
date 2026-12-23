'use client'

import type { Locale } from '../../../../lib/i18n/locales'
import { useLocale } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { PortalShellView, type PortalShellViewModel } from '../../../shell/view/PortalShellView'
import { NS as ANSWERS_NS, START, type Ask, type AskFile } from '../../answers/model'
import type { AskFiles, FileState } from '../../answers/use-files'
import { AnswerWindow } from '../../answers/view/AnswerWindow'
import { NS } from '../model'
import { CustomerHomeView, type CustomerHomeViewModel } from './CustomerHomeView'

/**
 * SCR-183 as one case of the design review (owb-po-lm1): the portal frame (PortalShellView, its band filled as the live page fills
 * it: "Good morning, <first name>") around the customer's Home, with made-up data. The live page (CustomerHome) builds the same view
 * model from its two reads (the orders sheet and the frame's task list).
 */

export interface HomeCaseModel {
  shell: PortalShellViewModel
  home: CustomerHomeViewModel
  /** The pictures of what needs a yes, and which of it the open window shows (null: no window). */
  answers?: { readonly pictures: Readonly<Record<string, string>>; readonly open: readonly Ask[] | null; readonly change?: string } | null
}

const none = () => undefined
const filesOf = (pictures: Readonly<Record<string, string>>): AskFiles => ({ of: (file: AskFile): FileState => (pictures[file.id] ? { state: 'picture', url: pictures[file.id]! } : { state: 'loading' }), want: none })

/** A case is drawn in the page's language: its made-up words come in both. */
export type HomeCaseBuilder = (locale: Locale) => HomeCaseModel

export function HomeCase({ model: build }: { model: HomeCaseBuilder }) {
  const model = build(useLocale())
  return (
    <WithMessages namespaces={[NS, ANSWERS_NS, 'portal', 'shell', 'ds-words']}>
      <PortalShellView model={model.shell}>
        <CustomerHomeView
          model={model.home}
          answers={
            model.answers
              ? {
                  files: filesOf(model.answers.pictures),
                  open: none,
                  window: model.answers.open ? (
                    <AnswerWindow
                      asks={model.answers.open}
                      drafts={model.answers.change ? { [model.answers.change]: { yes: false, writing: false, words: '' } } : Object.fromEntries(model.answers.open.map((ask) => [ask.id, START]))}
                      big={null}
                      files={filesOf(model.answers.pictures)}
                      signedAs="Anna Esempio"
                      busy={false}
                      problem={null}
                      onClose={none}
                      onBig={none}
                      onTick={none}
                      onWrite={none}
                      onWords={none}
                      onSend={none}
                    />
                  ) : null,
                }
              : undefined
          }
        />
      </PortalShellView>
    </WithMessages>
  )
}
