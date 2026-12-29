import { useId, useState } from 'react'
import type { SquadMember, SquadWork } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { teamChatOnHost, type SidebarTeam, type TeamChat, type TeamTask } from '../conversation-teams'
import { openTaskMember, selectTask } from '../core-store'
import type { RowMark } from '../host-marks'
import { hostOf } from '../hosts'
import { localized, t } from '../i18n'
import { ChatWorkingBrain } from './ChatWorking'
import { Mark } from './HostMark'
import { SquadMark } from './TeamBadge'
import { ChatIcon, ChevronDownIcon, CodeIcon, ShieldCheckIcon } from './icons'
import './conversation-teams.css'

const WORK_STATE: Record<SquadWork['state'], string> = localized(() => ({
  queued: t('TeamCalls.queued'), starting: t('TeamCalls.starting'), running: t('TeamCalls.running'), awaiting: t('TeamCalls.awaiting'),
  completed: t('SquadWorkPanel.done'), failed: t('TeamCalls.failed'), cancelled: t('TeamCalls.cancelled')
}))

export function ConversationTeams({ teams, current, memberChat, searching, markOf, interrupted }: {
  teams: readonly (SidebarTeam & { host: HostKey })[]
  current: string | null
  memberChat: string | null
  searching: boolean
  markOf: (host: HostKey) => RowMark
  interrupted: (host: HostKey) => boolean
}) {
  const currentHost = hostOf(current)
  return <section className="sidebar-teams" aria-label={t('TeamCalls.title')}>
    {teams.length ? <ul>{teams.map((team) => <TeamRow key={`${team.host} ${team.squad.id}`} team={team}
      current={currentHost === team.host ? current : null} memberChat={memberChat} searching={searching}
      mark={markOf(team.host)} interrupted={interrupted(team.host)} />)}</ul>
      : <p className="task-list-empty">{searching ? t('ConversationTeams.noMatch') : t('ConversationTeams.noTeams')}</p>}
  </section>
}

function TeamRow({ team, current, memberChat, searching, mark, interrupted }: {
  team: SidebarTeam & { host: HostKey }
  current: string | null
  memberChat: string | null
  searching: boolean
  mark: RowMark
  interrupted: boolean
}) {
  const { host, squad, saved, tasks } = team
  const disclosure = useId()
  const [fold, setFold] = useState<{ expanded: boolean; current: string | null; searching: boolean }>()
  const [choice, setChoice] = useState<{ runId: string; current: string | null }>()
  const currentTask = tasks.find((task) => task.id === current)
  const task = (choice?.current === current ? tasks.find((entry) => entry.runId === choice.runId) : undefined) ?? currentTask ?? tasks[0]
  const expanded = fold?.current === current && fold.searching === searching ? fold.expanded : searching || !!currentTask
  return <li className="sidebar-team">
    <button type="button" className="sidebar-team-toggle" aria-expanded={expanded} aria-controls={disclosure}
      onClick={() => setFold({ expanded: !expanded, current, searching })}>
      <SquadMark squad={squad} />
      <span className="sidebar-team-name" title={squad.name}>{squad.name}</span>
      <Mark host={host} mark={mark} interrupted={interrupted} />
      <span className="sidebar-team-meta">{t('ConversationTeams.taskCount', { count: tasks.length })}</span>
      <ChevronDownIcon />
    </button>
    <div className="sidebar-team-content" id={disclosure} hidden={!expanded}>
      {expanded && (task ? <>
        <ul className="sidebar-team-tasks">
          {tasks.map((entry) => <li key={entry.runId}>
            <button type="button" className="sidebar-team-line" aria-pressed={task.runId === entry.runId}
              onClick={() => setChoice({ runId: entry.runId, current })}>
              <span className="sidebar-team-name" title={entry.title}>{entry.title}</span>
              {entry.state !== 'running' && <span className="sidebar-team-meta">{entry.state === 'paused' ? t('TeamCalls.paused') : t('TeamCalls.review')}</span>}
            </button>
          </li>)}
        </ul>
        <TeamTree host={host} task={task} current={current === task.id ? memberChat ?? task.primaryChatId : null} interrupted={interrupted} saved={saved} />
      </> : <>
        <p className="sidebar-team-meta">{t('ConversationTeams.noTasks')}</p>
        <p className="sidebar-team-meta">{t('ConversationTeams.savedRoster')}</p>
        <ul className="sidebar-team-roster">
          {squad.members.map((member) => <li key={member.id}>
            <MemberLine member={member} lead={member.id === squad.leaderId} />
          </li>)}
        </ul>
      </>)}
    </div>
  </li>
}

function MemberLine({ member, lead, active = false, note }: {
  member: Pick<SquadMember, 'name' | 'capability'>
  lead?: boolean
  active?: boolean
  note?: string
}) {
  const role = lead ? t('SquadWorkPanel.leader') : member.capability === 'develop' ? t('Squads.developmentTesting') : t('Squads.readOnlyAnalysis')
  return <div className="sidebar-team-line sidebar-team-role" data-active={active || undefined}>
    <span className="sidebar-team-icon" aria-hidden="true">{lead ? <ChatWorkingBrain active={active} /> : member.capability === 'develop' ? <CodeIcon /> : <ShieldCheckIcon />}</span>
    <span className="sidebar-team-name" title={member.name}>{member.name}</span>
    <span className="sidebar-team-meta">{role}{note && <> · {note}</>}</span>
  </div>
}

function TeamTree({ host, task, current, interrupted, saved }: {
  host: HostKey
  task: TeamTask
  current: string | null
  interrupted: boolean
  saved: boolean
}) {
  const open = (chat: TeamChat) => {
    if (!teamChatOnHost(host, task.id, task.runId, chat)) return
    if (chat.workId) openTaskMember(task.id, chat.id)
    else selectTask(task.id, 'chat')
  }
  const memberNote = (runOnly: boolean) => runOnly ? t('ConversationTeams.runOnly') : saved ? t('ConversationTeams.savedMember') : undefined
  const chatLine = (chat: TeamChat | null, label: string, status?: string) => {
    const active = !interrupted && !!chat?.active
    const title = chat?.title || label
    const contents = <>
      <span className="sidebar-team-icon" aria-hidden="true"><ChatIcon /></span>
      <span className="sidebar-team-name" title={title}>{title}</span>
      {status && <span className="sidebar-team-meta">{status}</span>}
    </>
    return chat ? <button type="button" className="sidebar-team-line" data-active={active || undefined}
      aria-current={(chat.currentAssignment && current === chat.id) || undefined} onClick={() => open(chat)}>{contents}</button>
      : <span className="sidebar-team-line">{contents}</span>
  }
  return <div className="sidebar-team-tree">
    {task.lead && <>
      <MemberLine member={task.lead.member} lead active={!interrupted && task.lead.chat?.active} note={memberNote(task.lead.member.runOnly)} />
      <ul className="sidebar-team-branches"><li>{chatLine(task.lead.chat, task.lead.chat ? t('ConversationTeams.leadChat') : t('ConversationTeams.noChat'))}</li></ul>
    </>}
    <ul className="sidebar-team-branches" aria-label={t('ConversationTeams.runRoster')}>
      {task.members.map((member) => <li key={member.id}>
        <MemberLine member={member} note={memberNote(member.runOnly)} />
        <ul className="sidebar-team-branches">
          {member.works.length ? member.works.map((work) => <li key={work.id} data-active={(!interrupted && work.chat?.active) || undefined}>
            {chatLine(work.chat, work.chat ? t('ConversationTeams.assignmentChat') : t('ConversationTeams.noChat'), WORK_STATE[work.state])}
          </li>) : <li><span className="sidebar-team-line sidebar-team-meta">{t('ConversationTeams.noAssignments')}</span></li>}
        </ul>
      </li>)}
    </ul>
  </div>
}
