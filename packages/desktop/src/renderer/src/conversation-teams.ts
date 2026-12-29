import { squadWorkActive, type AgentProfile, type Conversation, type Squad, type SquadMember, type SquadRun, type SquadWork, type Task } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { agentHome } from './agent-home'
import { conversationItem, itemMatches, taskItem } from './conversation-list-items'
import type { CoreState } from './host-store'
import { coreOf, hostOf } from './hosts'
import { getLanguage } from './i18n'
import type { MessageHits } from './message-hits'
import { orderedWorks } from './squad-progress'
import { latestSquadRun } from './work-activity'

type TeamAssignment = { work: SquadWork; member: SquadMember; chat: Conversation | null }
export type TeamTask = { id: string; runId: string; chat: Conversation; assignments: TeamAssignment[] }
export type SidebarTeam = { squad: Squad; home: Conversation | null; tasks: TeamTask[] }
type Conversations = Readonly<Record<string, Conversation>>
type TeamState = {
  squads: Readonly<Record<string, Squad>>
  tasks: Readonly<Record<string, Task>>
  conversations: Conversations
  agentProfiles: Readonly<Record<string, AgentProfile>>
  rpc: CoreState['rpc']
}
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

function leadHome(state: TeamState, squad: Squad): Conversation | null {
  const lead = squad.members.find(({ id }) => id === squad.leaderId)
  const profile = lead?.profileId ? state.agentProfiles[lead.profileId] : undefined
  if (!profile || (state.rpc && !state.rpc.features.includes('agent-home'))) return null
  const home = agentHome(profile, state.conversations)
  return home && !home.taskId && !home.squadRunId && (!home.profile || home.profile.id === profile.id) ? home : null
}

export function teamHomeOnHost(host: HostKey, squadId: string, chatId: string): boolean {
  if (hostOf(squadId) !== host || hostOf(chatId) !== host) return false
  const state = coreOf(host).getState()
  const squad = state.squads[squadId]
  return squad?.archivedAt === null && leadHome(state, squad)?.id === chatId
}

function taskChat(task: Task, run: SquadRun, conversations: Conversations): Conversation | undefined {
  if (!run.leaderConversationId || run.leaderConversationId !== task.conversationId) return
  const chat = conversations[run.leaderConversationId]
  if (chat?.taskId === task.id && !chat.squadRunId) return chat
}

function workChat(task: Task, run: SquadRun, work: SquadWork, conversations: Conversations): Conversation | null {
  if (!work.conversationId || work.conversationId === task.conversationId) return null
  const chat = conversations[work.conversationId]
  return chat?.squadRunId === run.id && (chat.taskId == null || chat.taskId === task.id) ? chat : null
}

type TeamChatLink = { memberId: string; workId: string }

// Notifications may have changed the task, assignment or chat since the row was drawn.
export function teamChatOnHost(host: HostKey, squadId: string, teamTask: Pick<TeamTask, 'id' | 'runId'>, chatId: string, link?: TeamChatLink): boolean {
  if (hostOf(squadId) !== host || hostOf(teamTask.id) !== host || hostOf(chatId) !== host) return false
  const state = coreOf(host).getState()
  const task = state.tasks[teamTask.id]
  const run = latestSquadRun(teamTask.id, confirmedTeamRuns(state))
  if (state.squads[squadId]?.archivedAt !== null || !task || run?.id !== teamTask.runId
      || run.squad.id !== squadId || run.state === 'paused' || !isCurrentTeamRun(task, run)) return false
  const lead = taskChat(task, run, state.conversations)
  if (!lead) return false
  if (!link) return lead.id === chatId
  return assignments(task, run, state.conversations).some(({ chat, work }) =>
    chat?.id === chatId && work.id === link.workId && work.memberId === link.memberId)
}

export function sidebarTeams(state: TeamState, runs: ReadonlyMap<string, SquadRun>, query: string, sort: 'recent' | 'created' | 'title', hits: MessageHits | null = null): SidebarTeam[] {
  const teams = new Map<string, SidebarTeam>()
  for (const squad of Object.values(state.squads)) {
    if (squad.archivedAt === null) teams.set(squad.id, { squad, home: leadHome(state, squad), tasks: [] })
  }
  const { tasks, conversations } = state
  const needle = query.toLowerCase()
  const matches = (name: string | undefined) => !!name?.toLowerCase().includes(needle)
  const chatMatches = (chat: Conversation | null) => chat && (itemMatches(conversationItem(chat), query) || hits?.get(chat.id)?.snippet !== undefined)
  const named = new Set(query ? [...teams.values()].filter(({ squad, home }) =>
    matches(squad.name) || matches(squad.members.find(({ id }) => id === squad.leaderId)?.name) || chatMatches(home)).map(({ squad }) => squad.id) : [])
  const ordered = [...runs.values()].sort((a, b) => sort === 'title'
    ? (tasks[a.taskId]?.title ?? '').localeCompare(tasks[b.taskId]?.title ?? '', getLanguage())
    : sort === 'created' ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt)
  for (const run of ordered) {
    const team = teams.get(run.squad.id)
    const task = tasks[run.taskId]
    if (!team || !task || run.state === 'paused' || !isCurrentTeamRun(task, run)) continue
    const chat = taskChat(task, run, conversations)
    if (!chat) continue
    const works = assignments(task, run, conversations)
    if (query && !named.has(team.squad.id) && !itemMatches(taskItem(task, chat), query) && !chatMatches(chat)
      && !works.some(({ member, chat }) => matches(member.name) || chatMatches(chat))) continue
    team.tasks.push({ id: task.id, runId: run.id, chat, assignments: works })
  }
  return [...teams.values()].filter(({ squad, tasks }) => !query || tasks.length > 0 || named.has(squad.id))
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

function assignments(task: Task, run: SquadRun, conversations: Conversations): TeamAssignment[] {
  if (run.state !== 'running') return []
  const members = new Map(run.squad.members.map((member) => [member.id, member]))
  const owners = currentAssignments(run.works)
  return orderedWorks(run.works).open.flatMap((work) => {
    const member = members.get(work.memberId)
    return member ? [{ work, member, chat: owners.has(work.id) ? workChat(task, run, work, conversations) : null }] : []
  })
}
