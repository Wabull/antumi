import type { ReactNode } from 'react'
import type { Conversation } from '@antumi/protocol'
import { conversationGlyph, conversationState, type ConversationGlyph } from '../conversation-state'
import { useCore } from '../core-store'
import { t } from '../i18n'
import type { TeamStatus } from '../work-activity'
import { ChatIcon, ClockIcon, WarningIcon } from './icons'
import { Spinner } from './Spinner'

// How a row of the conversation list stands, by a shape and a word as well as a colour: the shapes
// are those a folded group sums its rows up with (ConversationGroupActivity).
export type RowStanding = { glyph: ConversationGlyph; label: string }

const ICON: Record<Exclude<ConversationGlyph, 'idle'>, (props: object) => ReactNode> = { awaiting: ClockIcon, failed: WarningIcon, unseen: ChatIcon, running: Spinner }

function standingLabel(conversation: Conversation, glyph: ConversationGlyph): string {
  if (glyph === 'unseen') return t('OverviewStream.newReply')
  const { chat, sessionId } = conversation
  if (glyph === 'awaiting' && sessionId && chat?.turn === 'awaiting' && chat.request) return t(chat.request.kind === 'approval' ? 'ConversationList.teamApproval' : 'ConversationList.teamReply')
  return conversationState(conversation).label
}

// A team's task stands as its whole team does; at rest it may still have a reply to read.
export function useRowStanding(conversation: Conversation, team?: TeamStatus): RowStanding {
  const unseen = useCore((s) => Boolean(s.unseen[conversation.id]))
  if (team && !(team.glyph === 'idle' && unseen)) return team
  const glyph = team ? 'unseen' : conversationGlyph(conversation, unseen)
  return { glyph, label: standingLabel(conversation, glyph) }
}

// short: the one on a compact row's only line, beside or in place of its age.
export function ConversationStanding({ standing: { glyph, label }, short = false }: { standing: RowStanding; short?: boolean }) {
  if (glyph === 'idle') return null
  const Icon = ICON[glyph]
  return <span className={short ? 'conversation-standing conversation-standing-short' : 'conversation-standing'} data-glyph={glyph} title={short ? label : undefined}>
    <span className="conversation-standing-icon" aria-hidden="true"><Icon /></span>
    <span className="conversation-standing-word">{label}</span>
  </span>
}
