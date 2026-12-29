import { squadWorkActive, type Conversation, type Squad, type SquadMember, type SquadRun, type SquadWork, type Task } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import type { CoreState } from './host-store'
import { coreOf, hostOf } from './hosts'
import { getLanguage } from './i18n'
import { orderedWorks } from './squad-progress'
import { latestSquadRun } from './work-activity'

type TeamChatLink = { id: string; memberId: string; workId?: string }
export type TeamChat = TeamChatLink & { title: string | null; active: boolean; currentAssignment: boolean }
type TeamWork = { id: string; state: SquadWork['state']; chat: TeamChat | null }
type TeamMember = Pick<SquadMember, 'id' | 'name' | 'capability'> & { runOnly: boolean; works: TeamWork[] }
export type TeamTask = {
  id: string
  runId: string
  title: string
  state: SquadRun['state']
  lead: { member: TeamMember; chat: TeamChat | null } | null
  members: TeamMember[]
  primaryChatId: string | null
}
export type SidebarTeam = { squad: Squad; saved: boolean; tasks: TeamTask[] }
type Conversations = Readonly<Record<string, Conversation>>
const NO_RUNS: Readonly<Record<string, SquadRun>> = {}

export function confirmedTeamRuns({ rpc, teamSidebarRuns }: Pick<CoreState, 'rpc' | 'teamSidebarRuns'>): Readonly<Record<string, SquadRun>> {
  return rpc && teamSidebarRuns ? teamSidebarRuns : NO_RUNS
}

export function isCurrentTeamRun(task: Task, run: SquadRun): boolean {
  if (run.taskId !== task.id || run.squad.id !== task.squadId) return false
  // Redo retains history and the task ID, so the latest run can still belong to an earlier attempt.
  const lastAttempt = task.attempts.at(-1)
  if (lastAttempt && run.createdAt <= lastAttempt.at) return false
  return task.status === 'review' ? run.state === 'review' : task.status === 'running' && (run.state === 'running' || run.state === 'paused')
}

function leadConversation(task: Task, run: SquadRun, conversations: Conversations): Conversation | undefined {
  if (!run.leaderConversationId || run.leaderConversationId !== task.conversationId) return
  const chat = conversations[run.leaderConversationId]
  if (chat?.taskId === task.id && !chat.squadRunId) return chat
}

function workConversation(task: Task, run: SquadRun, work: SquadWork, conversations: Conversations): Conversation | undefined {
  if (!task.conversationId || !work.conversationId || work.conversationId === task.conversationId) return
  const chat = conversations[work.conversationId]
  if (chat?.squadRunId === run.id && (chat.taskId == null || chat.taskId === task.id)) return chat
}

// Notifications may have changed the task, assignment or chat since the row was drawn.
export function teamChatOnHost(host: HostKey, taskId: string, runId: string, link: TeamChatLink): boolean {
  if (hostOf(taskId) !== host || hostOf(link.id) !== host) return false
  const state = coreOf(host).getState()
  const { tasks, conversations } = state
  const task = tasks[taskId]
  const run = latestSquadRun(taskId, confirmedTeamRuns(state))
  if (!task || run?.id !== runId || !isCurrentTeamRun(task, run) || !run.squad.members.some(({ id }) => id === link.memberId)) return false
  if (!link.workId) return link.memberId === run.squad.leaderId && leadConversation(task, run, conversations)?.id === link.id
  const work = run.works.find(({ id, memberId }) => id === link.workId && memberId === link.memberId)
  return work !== undefined && workConversation(task, run, work, conversations)?.id === link.id
}

export function sidebarTeams({ squads, tasks, conversations }: {
  squads: Readonly<Record<string, Squad>>
  tasks: Readonly<Record<string, Task>>
  conversations: Conversations
}, runs: ReadonlyMap<string, SquadRun>, query: string, sort: 'recent' | 'created' | 'title'): SidebarTeam[] {
  const teams = new Map<string, SidebarTeam>()
  for (const squad of Object.values(squads)) {
    if (squad.archivedAt === null) teams.set(squad.id, { squad, saved: true, tasks: [] })
  }
  const needle = query.toLowerCase()
  const matches = (text: string | null | undefined) => !!text?.toLowerCase().includes(needle)
  const named = (squad: Squad) => matches(squad.name) || squad.members.some((member) => matches(member.name))
  const ordered = [...runs.values()].sort((a, b) => sort === 'title'
    ? (tasks[a.taskId]?.title ?? '').localeCompare(tasks[b.taskId]?.title ?? '', getLanguage())
    : sort === 'created' ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt)
  for (const run of ordered) {
    const task = tasks[run.taskId]
    if (!task || !isCurrentTeamRun(task, run)) continue
    const saved = squads[run.squad.id]
    const squad = saved ?? run.squad
    const entry = teamTask(run, task, saved, conversations)
    if (query && !named(squad) && !matches(task.title) && !matches(entry.lead?.member.name) && !matches(entry.lead?.chat?.title) && !entry.members.some((member) =>
      matches(member.name) || member.works.some((work) => matches(work.chat?.title)))) continue
    const team = teams.get(squad.id) ?? { squad, saved: Boolean(saved), tasks: [] }
    team.tasks.push(entry)
    teams.set(squad.id, team)
  }
  return [...teams.values()].filter((team) => !query || team.tasks.length > 0 || named(team.squad))
    .sort((a, b) => a.squad.name.localeCompare(b.squad.name, getLanguage()))
}

function currentAssignments(works: readonly SquadWork[]): Set<string> {
  const byChat = new Map<string, SquadWork[]>()
  for (const work of works) {
    if (!work.conversationId) continue
    const others = byChat.get(work.conversationId)
    if (others) others.push(work)
    else byChat.set(work.conversationId, [work])
  }
  const current = new Set<string>()
  for (const assignments of byChat.values()) {
    // A handoff can keep one chat across several assignments, with one live owner at most.
    const owners = assignments.length === 1 ? assignments : assignments.filter(squadWorkActive)
    const [owner] = owners
    if (owner && owners.length === 1) current.add(owner.id)
  }
  return current
}

function teamTask(run: SquadRun, task: Task, saved: Squad | undefined, conversations: Conversations): TeamTask {
  const savedIds = new Set(saved?.members.map(({ id }) => id))
  const runIds = new Set(run.squad.members.map(({ id }) => id))
  const current = currentAssignments(run.works)
  const linked = (chat: Conversation | undefined, memberId: string, ownsChat: boolean, working: boolean, workId?: string): TeamChat | null => {
    if (!chat) return null
    return { id: chat.id, memberId, workId, title: chat.title, currentAssignment: ownsChat,
      active: ownsChat && working && run.state === 'running' && Boolean(chat.sessionId) && chat.chat?.turn === 'running' }
  }
  const works = new Map<string, TeamWork[]>()
  const { open, ended } = orderedWorks(run.works)
  for (const work of [...open, ...ended]) {
    if (!runIds.has(work.memberId)) continue
    const memberWorks = works.get(work.memberId) ?? []
    memberWorks.push({ id: work.id, state: work.state,
      chat: linked(workConversation(task, run, work, conversations), work.memberId, current.has(work.id), work.state === 'running', work.id) })
    works.set(work.memberId, memberWorks)
  }
  const roster = [...run.squad.members, ...(saved?.members.filter(({ id }) => !runIds.has(id)) ?? [])]
  const members = roster.map(({ id, name, capability }): TeamMember => ({
    id, name, capability, runOnly: saved !== undefined && !savedIds.has(id), works: works.get(id) ?? []
  }))
  const lead = members.find((member) => member.id === run.squad.leaderId)
  return { id: task.id, title: task.title, primaryChatId: task.conversationId, runId: run.id, state: run.state,
    lead: lead ? { member: lead, chat: linked(leadConversation(task, run, conversations), lead.id, true, true) } : null,
    members: members.filter((member) => member.id !== run.squad.leaderId) }
}
