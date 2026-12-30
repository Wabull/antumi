import { useId, useState, type ReactNode } from 'react'
import type { Conversation, SquadWork } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { requestChatFind } from '../chat-find-requests'
import { openTeamHome, teamChatOnHost, teamHomeOnHost, type SidebarTeam, type TeamTask } from '../conversation-teams'
import { openTaskMember } from '../core-store'
import { HostScope } from '../host-scope'
import { localized, t } from '../i18n'
import type { MessageHits } from '../message-hits'
import { AgentAvatar } from './AgentAvatar'
import { ConversationSnippet, type SidebarHeaderSort } from './ConversationListRow'
import { ConversationMark } from './ConversationStatus'
import { AgentIcon, ChevronDownIcon } from './icons'
import './conversation-teams.css'

const WORK_STATE: Record<SquadWork['state'], string> = localized(() => ({
  queued: t('TeamCalls.queued'), starting: t('TeamCalls.starting'), running: t('TeamCalls.running'), awaiting: t('TeamCalls.awaiting'),
  completed: t('SquadWorkPanel.done'), failed: t('TeamCalls.failed'), cancelled: t('TeamCalls.cancelled')
}))

type TeamRows = {
  current: string | null
  memberChat: string | null
  query: string
  orderFor: SidebarHeaderSort
  homeRow: (host: HostKey, home: Conversation, name: string, canOpen: () => boolean) => ReactNode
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
      : <p className="task-list-empty">{rows.query ? t('ConversationTeams.noMatch') : t('ConversationTeams.noTeams')}</p>}
  </section>
}

function TeamRow({ team, current, memberChat, query, hits, orderFor, homeRow, taskRow }: TeamRows & {
  team: SidebarTeam & { host: HostKey }
  hits?: MessageHits | null
}) {
  const { host, squad, home, firstHome, tasks } = team
  const disclosure = useId()
  const [fold, setFold] = useState<boolean>()
  const [foldedQuery, setFoldedQuery] = useState('')
  const expanded = tasks.length > 0 && (query ? foldedQuery !== query : fold ?? tasks.some(({ id }) => id === current))
  const order = orderFor(host, squad.id, squad.name)
  return <li className="sidebar-team">
    <div className="sidebar-team-home" data-works={tasks.length > 0 || undefined} {...order?.drop}>
      {order?.handle}
      {home ? homeRow(host, home, squad.name, () => teamHomeOnHost(host, squad.id, home.id)) :
        firstHome ? <button type="button" className="task-row conversation-row" aria-describedby={`${disclosure}-team`}
          aria-label={t('ConversationList.openAgentHome', { name: firstHome.name })} onClick={() => void openTeamHome(host, squad.id, firstHome.id)}>
          <span className="agent-status-mark"><AgentAvatar id={firstHome.id} /></span>
          <span className="conversation-row-title">
            <span className="task-row-title">{firstHome.name}</span>
            <span className="sidebar-team-name" id={`${disclosure}-team`} title={squad.name}>{squad.name}</span>
          </span>
          <span className="task-row-meta">{t('AgentHome.open')}</span>
        </button> : <div className="sidebar-team-unavailable"><strong>{squad.name}</strong><span>{t('ConversationTeams.homeUnavailable')}</span></div>}
      {tasks.length > 0 && <button type="button" className="icon-button sidebar-team-toggle" aria-expanded={expanded}
        aria-controls={disclosure} aria-label={t('ConversationTeams.workToggle', { name: squad.name })}
        onClick={() => query ? setFoldedQuery(expanded ? query : '') : setFold(!expanded)}>
        <ChevronDownIcon />
      </button>}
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
      const contents = <>
        {chat ? <ConversationMark conversation={chat} /> : <span className="sidebar-team-agent"><AgentIcon agent={member.agent} /></span>}
        <span className="sidebar-team-worker">{member.name}</span>
        <span className="sidebar-team-work-status" data-awaiting={work.state === 'awaiting' || undefined}>{status}</span>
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
