'use client'

import Link from 'next/link'
import { Mail, Users } from 'lucide-react'
import { DetailPopover } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { AnswerLine, Section } from '../../../../../../lib/record-sections/Kit'
import { PeoplePicture } from '../../../../../../lib/people-picture/view/PeoplePicture'
import { useT } from '../../../../../../lib/i18n/provider'
import { faceCountsOf, type PersonFace } from '../../people/faces'
import { PEOPLE_ANSWER_ID } from '../../people/model'
import { scrollWay } from '../../../../../../lib/less-motion/scroll-way'

/** The section the full table lives in (the "More" under the faces); a face's card opens it. */
export const PEOPLE_MORE_ID = 'people-more'

/**
 * owr-s2-18 (look round 2, S2-23 / C-O12; prototype rec.js:232 `answerLine('users', 'blue', …)`) — the tab's ONE answer line, on top:
 * "<b>4 people</b> of the customer, <b>3</b> of the factory work for this customer." (the faces' own counts), and, for who keeps People
 * by customer (the owner and the admin; prototype `chatBoss()`), its door "People by customer". No chips: the facts and the chips of
 * what waits on us are the first thing in the section's "More". Draws what it is given.
 */
export function PeopleLine({ faces, byCustomerHref }: { readonly faces: readonly PersonFace[]; readonly byCustomerHref?: string | null }) {
  const t = useT('customer-people')
  const counts = faceCountsOf(faces)
  return (
    <div id={PEOPLE_ANSWER_ID} className="fw-ca-ans">
      <AnswerLine
        icon={<Users aria-hidden />}
        tone="blue"
        doors={
          byCustomerHref ? (
            <Link className="nds-btn sm" href={byCustomerHref}>
              <Users size={14} aria-hidden />
              <span>{t('faces.byCustomer')}</span>
            </Link>
          ) : undefined
        }
      >
        <strong>{t('faces.lineWho', { count: counts.customer })}</strong> {t('faces.lineOf')} <strong>{counts.factory}</strong> {t('faces.lineEnd')}
      </AnswerLine>
    </div>
  )
}

/**
 * owr-s2-10 step 2 (O12; prototype rec.js custBody people `.ppl`): ONE People section of faces — the customer's people and the factory's
 * given to this customer, as face chips (letters, the name, "role · customer" or "Factory office"). A face opens a small card: its
 * e-mail door, its portal login, and the door to all the details (the table, in the section's "More" below). Draws what it is given.
 * owr-s2-18 (prototype rec.js:233 `answer: people.length ? '' : 'No person yet.'`): the counts left for the tab's answer line on top
 * (PeopleLine); the section has no line of its own while it has faces.
 */
export function PeopleFaces({ faces, customer, onAdd }: { readonly faces: readonly PersonFace[]; readonly customer: string; /** Adds the first person (absent: not for this reader). */ readonly onAdd?: (() => void) | undefined }) {
  const t = useT('customer-people')
  const subOf = (face: PersonFace) => (face.side === 'factory' ? t('faces.factory') : `${face.role ?? t('faces.contact')} · ${customer}`)
  const openDetails = () => {
    if (typeof document === 'undefined') return
    const more = document.getElementById(PEOPLE_MORE_ID)
    if (more) {
      more.setAttribute('open', '')
      more.scrollIntoView({ block: 'start', behavior: scrollWay() })
    }
  }
  return (
    <Section id="people-faces" icon={<Users aria-hidden />} tone="blue" count={faces.length} title={t('faces.title')} info={<p>{t('faces.info')}</p>}>
      {faces.length === 0 ? (
        <p className="fw-ca-faces-none">
          {t('faces.none')}{' '}
          {onAdd && (
            <Button size="sm" onClick={onAdd}>
              {t('faces.add')}
            </Button>
          )}
        </p>
      ) : (
        <ul className="fw-ca-faces">
          {faces.map((face) => (
            <li key={face.key}>
              <DetailPopover
                triggerClassName="fw-ca-face"
                triggerLabel={t('faces.open', { name: face.name })}
                label={face.name}
                trigger={
                  <>
                    <PeoplePicture source={{ name: face.name }} size="md" nameBeside />
                    <span className="fw-ca-face-words">
                      <strong>{face.name}</strong>
                      <span>{subOf(face)}</span>
                    </span>
                  </>
                }
              >
                {({ close }) => (
                  <div className="fw-ca-facecard">
                    <p className="fw-ca-facecard-head">
                      <strong>{face.name}</strong>
                      <span>{subOf(face)}</span>
                    </p>
                    {face.email ? (
                      <a className="fw-ca-facecard-mail" href={`mailto:${face.email}`}>
                        <Mail size={14} aria-hidden /> {face.email}
                      </a>
                    ) : face.side === 'customer' ? (
                      <p className="fw-ca-facecard-quiet">{t('faces.noMail')}</p>
                    ) : null}
                    {face.side === 'customer' ? <p className="fw-ca-facecard-quiet">{t(face.portal ? `faces.portal.${face.portal.status}` : 'faces.noLogin')}</p> : null}
                    {face.side === 'customer' ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          close({ returnFocus: false })
                          openDetails()
                        }}
                      >
                        {t('faces.details')}
                      </Button>
                    ) : null}
                  </div>
                )}
              </DetailPopover>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
