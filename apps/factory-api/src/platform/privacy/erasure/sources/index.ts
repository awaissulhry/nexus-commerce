import type { DataSubjectKind } from '@nexus/factory-domain/privacy/retention/requests'
import { signedAnswers } from './answers'
import { ownRecords } from './own'
import { accountRecords, contactRecords, personalValues, rosterRecords, workRecords } from './records'
import { attachments, history, mails, messages, unsentMessages } from './shared'
import type { PersonSource } from './type'

/**
 * Every source of a person's data (B-W2b-405; PLT-202, PLT-203): ONE LINE PER SOURCE (a step that keeps personal data in a new
 * table adds its source here, with what the package shows and what an erasure does). The person's own record comes first.
 */
export const PERSON_SOURCES: readonly PersonSource[] = [
  ownRecords,
  contactRecords,
  // B-CP-075: the people a customer's portal draft orders name.
  rosterRecords,
  personalValues,
  workRecords,
  accountRecords,
  // What they answered in the portal or through a link.
  signedAnswers,
  messages,
  unsentMessages,
  mails,
  // B-W2b-GF1 (F54): the files attached to what they sent and wrote.
  attachments,
  history,
]

export const sourcesFor = (kind: DataSubjectKind): readonly PersonSource[] => PERSON_SOURCES.filter((source) => source.kinds.includes(kind))
