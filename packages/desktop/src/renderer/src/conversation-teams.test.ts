import { describe, expect, it } from 'vitest'
import { AgentProfile, Squad, SquadRun, SquadWork, Task } from '@antumi/protocol'
import { arrangePart, listRows, type ListState } from './conversation-list-hosts'
import { sidebarTeams, teamChatOnHost, teamHomeOnHost } from './conversation-teams'
import { hostOf, registerHost, removeHost } from './hosts'
import { byId, chat, fakeCore, task, uuid as id } from './test-two-hosts'

const lead = { id: id(1), name: 'Coordinator', agent: 'codex', profileId: id(7) }
const worker = { id: id(2), name: 'Worker', agent: 'codex', profileId: id(8), capability: 'develop' }
const extra = { ...worker, id: id(3), name: 'Second worker' }
const roster = { ...worker, id: id(4), name: 'Idle roster member' }
const squad = Squad.parse({ id: id(11), name: 'Survey team', members: [lead, worker, roster], leaderId: lead.id, createdAt: 1, updatedAt: 1, archivedAt: null })
const idle = Squad.parse({ ...squad, id: id(12), name: 'Back office' })
const profile = AgentProfile.parse({ id: lead.profileId, name: lead.name, agent: 'codex', capability: 'develop', createdAt: 1, updatedAt: 1, archivedAt: null, homeConversationId: id(140) })
const home = chat(140, 'Coordinator Home', { agent: 'codex', profile, pinnedAt: 1 })
const survey = task(100, 'Window takeoff', { squadId: squad.id, conversationId: id(110), status: 'running' })
const secondTask = task(101, 'Change order signatures', { squadId: squad.id, conversationId: id(111), status: 'running' })
const work = (n: number, memberId: string, conversationId: string | null, state: SquadWork['state']) => SquadWork.parse({
  id: id(n), memberId, conversationId, capability: 'develop', state, instruction: 'Assignment contents',
  result: null, error: null, delivered: false, createdAt: n, updatedAt: n
})
const run = (n: number, task: Task, works: SquadWork[], addMember = false) => SquadRun.parse({
  id: id(n), taskId: task.id, squad: addMember ? { ...squad, members: [...squad.members, extra] } : squad,
  leaderConversationId: task.conversationId, state: 'running', works, allowBypass: false, permissionMode: 'ask',
  summary: 'Run contents', createdAt: n, updatedAt: n
})
const assigned = work(21, worker.id, id(120), 'awaiting')
const queued = work(22, extra.id, null, 'queued')
const temporary = work(23, extra.id, id(121), 'running')
const otherAssignment = work(24, worker.id, id(122), 'running')
const history = work(26, roster.id, id(123), 'completed')
const surveyRun = run(201, survey, [assigned, queued, temporary, history], true)
const secondRun = run(200, secondTask, [otherAssignment])
const runs = new Map([[survey.id, surveyRun], [secondTask.id, secondRun]])
const leadChat = chat(110, 'Survey lead', { taskId: survey.id })
const secondLead = chat(111, 'Second lead', { taskId: secondTask.id, pinnedAt: 1 })
const main = chat(120, 'Verify openings', { squadRunId: surveyRun.id, sessionId: 'approval-session',
  chat: { turn: 'awaiting', request: { kind: 'approval', requestId: 'approve', tool: 'test', title: 'Approve the check', decisions: ['allow', 'deny'], open: 1 } } })
const second = chat(121, 'Check schedule', { squadRunId: surveyRun.id })
const other = chat(122, 'Read issue', { squadRunId: secondRun.id })
const previous = chat(123, 'Old assignment', { squadRunId: surveyRun.id })
const free = chat(130, 'Verify openings', { agent: 'codex', profile: home.profile })
const child = chat(131, 'Delegated side chat', { parentConversationId: leadChat.id })
const rpc = fakeCore({}, ['agent-home', 'agent-profiles', 'squads', 'task-conversation-summaries']).rpc
const state = {
  conversations: byId(home, leadChat, secondLead, main, second, other, previous, free, child),
  tasks: byId(survey, secondTask),
  squads: byId(squad, idle),
  agentProfiles: byId(profile),
  rpc
}
const project = (query = '', changes: Parameters<typeof sidebarTeams>[0] = state, latest = runs) => sidebarTeams(changes, latest, query, 'recent')
const surveyTree = (teams: ReturnType<typeof project>) => teams.flatMap(({ tasks }) => tasks).find(({ id }) => id === survey.id)
const rebased = { ...survey, attempts: [{ reason: null, branches: [], at: 202 }] }

describe('Teams sidebar', () => {
  it('uses the exact Home for each saved Team, including one with the same lead and no work', () => {
    const teams = project()
    expect(teams.map(({ squad, home, tasks }) => [squad.id, home?.id, tasks.map(({ id, runId }) => [id, runId])])).toEqual([
      [idle.id, home.id, []], [squad.id, home.id, [[survey.id, surveyRun.id], [secondTask.id, secondRun.id]]]
    ])
  })

  it('requires a saved Team, configured lead and matching Home summary', () => {
    const withoutTeam = project('', { ...state, squads: byId(idle) })
    expect(withoutTeam.map(({ squad }) => squad.id)).toEqual([idle.id])
    const withoutLead = { ...squad, members: squad.members.map((member) => member.id === lead.id ? { ...member, profileId: undefined } : member) }
    const sameName = { ...home, id: free.id }
    const noHome = { ...profile, homeConversationId: undefined }
    for (const changes of [
      { squads: byId(withoutLead) },
      { agentProfiles: byId(noHome) },
      { agentProfiles: {} },
      { conversations: byId(sameName, leadChat) },
      { conversations: { ...state.conversations, [home.id]: { ...home, profile: { ...profile, id: worker.profileId } } } },
      { rpc: fakeCore({}, ['squads']).rpc }
    ]) {
      expect(project('', { ...state, squads: byId(squad), ...changes })[0]?.home).toBeNull()
    }
  })

  it('keeps concurrent assignments with the same profile separate and excludes idle and historical workers', () => {
    const [surveyTask, otherTask] = project().find((entry) => entry.squad.id === squad.id)!.tasks
    const linked = (task: typeof surveyTask) => task?.assignments.map(({ member, work, chat }) => [member.id, work.id, chat?.id ?? null])
    expect(surveyTask?.chat.id).toBe(leadChat.id)
    expect(linked(surveyTask)).toEqual([[worker.id, assigned.id, main.id], [extra.id, queued.id, null], [extra.id, temporary.id, second.id]])
    expect(linked(otherTask)).toEqual([[worker.id, otherAssignment.id, other.id]])
    expect(project(roster.name)).toEqual([])
    expect(project(previous.title)).toEqual([])
    expect(project(second.title)[0]?.tasks.map(({ id }) => id)).toEqual([survey.id])
    expect(project('Assignment contents')).toEqual([])
    expect(project('Run contents')).toEqual([])
  })

  it('includes acceptance waits and excludes paused, terminal and Redo history', () => {
    const reviewed = { ...survey, status: 'review' as const }
    const historical = { ...surveyRun, state: 'review' as const }
    const withTask = (task: Task) => ({ ...state, tasks: byId(task, secondTask) })
    const withRun = (run: SquadRun) => new Map([[survey.id, run], [secondTask.id, secondRun]])
    expect(surveyTree(project('', withTask(reviewed), withRun(historical)))?.assignments).toEqual([])
    expect(surveyTree(project('', state, withRun({ ...surveyRun, state: 'paused' })))).toBeUndefined()
    expect(surveyTree(project('', state, withRun({ ...surveyRun, state: 'cancelled' })))).toBeUndefined()
    expect(surveyTree(project('', withTask(rebased)))).toBeUndefined()
    expect(surveyTree(project('', withTask(rebased), withRun(run(203, rebased, [queued], true))))?.assignments)
      .toMatchObject([{ work: { id: queued.id }, chat: null }])
  })

  it('requires task and worker summaries to match their exact run identities', () => {
    for (const summary of [undefined, { ...free, id: main.id }, { ...main, squadRunId: secondRun.id }, { ...main, taskId: secondTask.id }]) {
      const conversations = { ...state.conversations }
      if (summary) conversations[main.id] = summary
      else delete conversations[main.id]
      expect(surveyTree(project('', { ...state, conversations }))?.assignments.find(({ work }) => work.id === assigned.id)?.chat).toBeNull()
    }
    expect(surveyTree(project('', state, new Map([[survey.id, { ...surveyRun, leaderConversationId: free.id }]])))).toBeUndefined()
    expect(surveyTree(project('', { ...state, tasks: byId({ ...survey, squadId: idle.id }, secondTask) }))).toBeUndefined()
  })

  it('revalidates the host, Home, task and current assignment when a row is opened', () => {
    const host = 'ssh:teams-sidebar-owner'
    const otherHost = 'ssh:teams-sidebar-foreign'
    const foreign = registerHost(otherHost)
    const local = registerHost(host)
    const foreignOnly = chat(132, 'Foreign conversation', { squadRunId: surveyRun.id })
    foreign.setState({ conversations: byId(foreignOnly) })
    const original = { ...surveyRun, works: [...surveyRun.works, work(27, extra.id, foreignOnly.id, 'running')] }
    local.setState({ ...state, conversations: { ...state.conversations, [foreignOnly.id]: foreignOnly },
      teamSidebarRuns: byId(original, secondRun) })
    const taskLink = { id: survey.id, runId: original.id }
    const assignment = { memberId: worker.id, workId: assigned.id }
    const open = (id: string, link = assignment) => teamChatOnHost(host, squad.id, taskLink, id, link)
    try {
      expect(hostOf(foreignOnly.id)).toBe(otherHost)
      expect(local.getState().conversations[foreignOnly.id]).toBeUndefined()
      expect(teamHomeOnHost(host, squad.id, home.id)).toBe(true)
      expect(teamHomeOnHost(host, idle.id, home.id)).toBe(true)
      expect(teamHomeOnHost(host, squad.id, free.id)).toBe(false)
      expect(teamChatOnHost(host, squad.id, taskLink, leadChat.id)).toBe(true)
      expect(teamChatOnHost(host, idle.id, taskLink, leadChat.id)).toBe(false)
      expect(open(main.id)).toBe(true)
      expect(open(other.id)).toBe(false)
      expect(open(main.id, { ...assignment, memberId: extra.id })).toBe(false)
      expect(open(foreignOnly.id, { memberId: extra.id, workId: id(27) })).toBe(false)
      local.setState({ agentProfiles: byId({ ...profile, homeConversationId: free.id }) })
      expect(teamHomeOnHost(host, squad.id, home.id)).toBe(false)
      const handoff = { ...temporary, conversationId: main.id, retryOf: assigned.id }
      local.setState({ teamSidebarRuns: byId({ ...original, works: [assigned, handoff] }) })
      expect(open(main.id)).toBe(false)
      expect(open(main.id, { memberId: extra.id, workId: handoff.id })).toBe(false)
      local.setState({ teamSidebarRuns: byId({ ...original, works: [{ ...assigned, state: 'failed' }, handoff] }) })
      expect(open(main.id)).toBe(false)
      expect(open(main.id, { memberId: extra.id, workId: handoff.id })).toBe(true)
    } finally {
      removeHost(host)
      removeHost(otherHost)
    }
  })

  it('lists a task once even when pinned or matched by a message, and keeps other chats accessible', () => {
    const list: ListState = {
      ...state, squadRuns: byId(surveyRun, secondRun), agentGroups: [], discussions: {}, pullRequests: {}, complete: true
    }
    const preferences = { pinnedAgentIds: [profile.id], pinnedProjects: [], conversationSidebarOrder: { projects: [], rows: {}, children: {} }, projectNames: {} }
    const arrange = (kinds: 'all' | 'conversations', query = '', hits: Parameters<typeof arrangePart>[0]['hits'] = null, state = list) =>
      arrangePart({ state, rows: listRows(state, true), preferences, current: null, hits }, 'local', {
        by: 'project', sort: 'recent', kinds, showArchived: false, query, several: true
      })
    const all = arrange('all')
    expect(all.groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([child.id, free.id])
    expect(all.agents).toEqual([])
    expect(all.teamRows).toBe(3)
    expect(arrange('conversations').teams).toEqual([])
    const message = { stageId: 'search-stage', ref: 'search-message', role: 'user' as const }
    const hits = new Map([leadChat, free].map(({ id }) => [id, { conversationId: id, snippet: 'The invoice number', message }]))
    const found = arrange('all', 'invoice number', hits)
    expect(found.teams.flatMap(({ tasks }) => tasks.map(({ id }) => id))).toEqual([survey.id])
    expect(found.groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([free.id])
    const paused = { ...list, squadRuns: byId<SquadRun>({ ...surveyRun, state: 'paused' }, secondRun) }
    expect(arrange('all', '', null, paused).groups.flatMap(({ items }) => items.map(({ id }) => id))).not.toContain(survey.id)
    expect(arrange('all', 'invoice number', hits, paused).groups.flatMap(({ items }) => items.map(({ id }) => id))).toContain(survey.id)
  })
})
