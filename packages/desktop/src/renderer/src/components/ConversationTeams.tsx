import { useId, useState, type ReactNode } from 'react'
import type { Conversation, Squad, SquadWork } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import type { ConversationGlyph } from '../conversation-state'
import { requestChatFind } from '../chat-find-requests'
import { openTeamHome, teamChatOnHost, teamHomeOnHost, type SidebarTeam, type TeamTask } from '../conversation-teams'
import { foldGroup, useGroupFolds } from '../conversation-group-folds'
import { openTaskMember } from '../core-store'
import { HostScope } from '../host-scope'
import { localized, t } from '../i18n'
import type { MessageHits } from '../message-hits'
import { TEAM_ORDER_SCOPE } from '../sidebar-order'
import { ConversationSnippet, type SidebarHeaderSort } from './ConversationListRow'
import { ConversationStanding } from './ConversationStanding'
import { ConversationMark } from './ConversationStatus'
import { AgentIcon, ChevronDownIcon } from './icons'
import { SquadMark } from './TeamBadge'
import './conversation-teams.css'

const WORK_STATE: Record<SquadWork['state'], string> = localized(() => ({
  queued: t('TeamCalls.queued'), starting: t('TeamCalls.starting'), running: t('TeamCalls.running'), awaiting: t('TeamCalls.awaiting'),
  completed: t('SquadWorkPanel.done'), failed: t('TeamCalls.failed'), cancelled: t('TeamCalls.cancelled')
}))

const WORK_GLYPH: Partial<Record<SquadWork['state'], ConversationGlyph>> = { starting: 'running', running: 'running', awaiting: 'awaiting', failed: 'failed' }

type TeamRows = {
  current: string | null
  memberChat: string | null
  query: string
  orderFor: SidebarHeaderSort
  homeRow: (host: HostKey, home: Conversation, squad: Squad, canOpen: () => boolean) => ReactNode
  activity: (team: SidebarTeam) => ReactNode
  taskRow: (host: HostKey, id: string, canOpen: () => boolean) => ReactNode
}

export function ConversationTeams({ teams, hitsOf, ...rows }: TeamRows & {
  teams: readonly (SidebarTeam & { host: HostKey })[]
  hitsOf: (host: HostKey) => MessageHits | null | undefined
}) {
  return <section className="sidebar-teams" aria-label={t('TeamCalls.title')}>
    {teams.length ? <ul>{teams.map((team) => <HostScope key={`${team.host} ${team.squad.id}`} host={team.host}>
      <TeamRow team={team} hits={hitsOf(team.host)} {...rows} />
    </HostScope>)}</ul>
      : <p className="task-list-empty">{t('ConversationTeams.noMatch')}</p>}
  </section>
}

function TeamRow({ team, current, memberChat, query, hits, orderFor, homeRow, activity, taskRow }: TeamRows & {
  team: SidebarTeam & { host: HostKey }
  hits?: MessageHits | null
}) {
  const { host, squad, home, firstHome, tasks } = team
  const disclosure = useId()
  const foldedIn = useGroupFolds()
  const foldKey = `${TEAM_ORDER_SCOPE}:${squad.id}`
  const [foldedQuery, setFoldedQuery] = useState('')
  const expanded = tasks.length > 0 && (query ? foldedQuery !== query : !foldedIn(foldKey, [host]))
  const order = orderFor(host, squad.id)
  return <li className="sidebar-team">
    <div className="sidebar-team-home" data-works={tasks.length > 0 || undefined} {...order?.drop}>
      {order?.handle}
      {home ? homeRow(host, home, squad, () => teamHomeOnHost(host, squad.id, home.id)) :
        firstHome ? <button type="button" className="task-row conversation-row" title={t('AgentHome.open')} onClick={() => void openTeamHome(host, squad.id, firstHome.id)}>
          <SquadMark squad={squad} />
          <span className="conversation-row-title">
            <span className="task-row-title">{squad.name}</span>
            <span className="sidebar-team-lead" title={firstHome.name}>{firstHome.name}</span>
          </span>
        </button> : <div className="task-row conversation-row sidebar-team-unavailable" title={t('ConversationTeams.homeUnavailable')}>
          <SquadMark squad={squad} />
          <span className="conversation-row-title">
            <span className="task-row-title">{squad.name}</span>
            <span className="sidebar-team-lead">{t('ConversationTeams.homeUnavailable')}</span>
          </span>
        </div>}
      {tasks.length > 0 && <span className="sidebar-team-tail">
        {!expanded && activity(team)}
        <span className="count" aria-hidden="true">{tasks.length}</span>
        <button type="button" className="icon-button sidebar-team-toggle" aria-expanded={expanded}
        aria-controls={disclosure} aria-label={t('ConversationTeams.workToggle', { name: squad.name })}
        onClick={() => query ? setFoldedQuery(expanded ? query : '') : foldGroup(foldKey, [host], expanded)}>
        <ChevronDownIcon />
        </button>
      </span>}
    </div>
    {tasks.length > 0 && <ul className="sidebar-team-tasks" id={disclosure} hidden={!expanded}>
      {expanded && tasks.map((task) => <li key={task.id}>
        {taskRow(host, task.id, () => teamChatOnHost(host, squad.id, task, task.chat.id))}
        <Assignments host={host} teamId={squad.id} task={task} current={current === task.id ? memberChat : null} query={query} hits={hits} />
      </li>)}
    </ul>}
  </li>
}

function Assignments({ host, teamId, task, current, query, hits }: {
  host: HostKey
  teamId: string
  task: TeamTask
  current: string | null
  query: string
  hits?: MessageHits | null
}) {
  if (task.assignments.length === 0) return null
  return <ul className="sidebar-team-assignments">
    {task.assignments.map(({ member, work, chat }) => {
      const hit = chat && query ? hits?.get(chat.id) : undefined
      const status = work.state === 'awaiting' && chat?.chat?.request?.kind === 'approval' ? t('ConversationList.teamApproval') : WORK_STATE[work.state]
      const glyph = WORK_GLYPH[work.state]
      const contents = <>
        {chat ? <ConversationMark conversation={chat} /> : <span className="sidebar-team-agent"><AgentIcon agent={member.agent} /></span>}
        <span className="sidebar-team-worker">{member.name}</span>
        {glyph ? <ConversationStanding standing={{ glyph, label: status }} /> : <span className="sidebar-team-work-status">{status}</span>}
        {hit?.snippet && <ConversationSnippet text={hit.snippet} query={query} />}
      </>
      return <li key={work.id}>
        {chat ? <button type="button" className="sidebar-team-assignment" title={chat.title} aria-current={chat.id === current || undefined}
          data-conversation-id={chat.id} onClick={() => {
            if (!teamChatOnHost(host, teamId, task, chat.id, { workId: work.id, memberId: member.id })) return
            if (hit) requestChatFind(chat.id, query, hit.message)
            openTaskMember(task.id, chat.id)
          }}>{contents}</button>
          : <div className="sidebar-team-assignment" title={t('ConversationTeams.noChat')}>{contents}</div>}
      </li>
    })}
  </ul>
}
