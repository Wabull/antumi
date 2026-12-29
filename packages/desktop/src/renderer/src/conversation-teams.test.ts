import { describe, expect, it } from 'vitest'
import { Conversation, Squad, SquadMember, SquadRun, SquadWork, Task } from '@antumi/protocol'
import { arrangePart, listRows, type ListState } from './conversation-list-hosts'
import { sidebarTeams, teamChatOnHost } from './conversation-teams'
import { hostOf, registerHost, removeHost } from './hosts'
import { fakeCore } from './test-two-hosts'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const lead = { id: id(1), name: 'Coordinator', agent: 'codex' }
const worker = { id: id(2), name: 'Worker', agent: 'codex', profileId: id(8), capability: 'develop' }
const extra = { ...worker, id: id(3), name: 'Worker 2' }
const squad = Squad.parse({ id: id(11), name: 'Survey team', members: [lead, worker], leaderId: lead.id, createdAt: 1, updatedAt: 1, archivedAt: null })
const idle = Squad.parse({ ...squad, id: id(12), name: 'Back office' })
const makeTask = (n: number, title: string) => Task.parse({
  id: id(n), squadId: squad.id, conversationId: id(n + 10), title, status: 'running', details: '', agent: 'codex',
  repos: [{ path: '/work', worktreePath: null, branch: null }],
  dependsOn: [], createdAt: n, updatedAt: n
})
const survey = makeTask(100, 'Window takeoff')
const review = makeTask(101, 'Change order signatures')
const chat = (n: number, title: string, fields: Partial<Conversation>) => Conversation.parse({
  id: id(n), title, titleLocked: true, agent: 'codex', workspacePath: '/work', projectPaths: ['/work'], managedWorkspace: false,
  sessionId: 'test-session', chat: { turn: 'running' }, createdAt: n, updatedAt: n, ...fields
})
const work = (n: number, memberId: string, conversationId: string | null, state: SquadWork['state']) => SquadWork.parse({
  id: id(n), memberId, conversationId, capability: 'develop', state, instruction: 'Assignment contents',
  result: null, error: null, delivered: false, createdAt: n, updatedAt: n
})
const run = (n: number, task: Task, works: SquadWork[], addMember = false) => SquadRun.parse({
  id: id(n), taskId: task.id, squad: addMember ? { ...squad, members: [...squad.members, extra] } : squad,
  leaderConversationId: task.conversationId, state: 'running', works, allowBypass: false, permissionMode: 'ask',
  summary: 'Run contents', createdAt: n, updatedAt: n
})
const assigned = work(21, worker.id, id(120), 'running')
const queued = work(22, extra.id, null, 'queued')
const temporary = work(23, extra.id, id(121), 'running')
const otherAssignment = work(24, worker.id, id(122), 'running')
const surveyRun = run(201, survey, [assigned, queued, temporary], true)
const reviewRun = run(200, review, [otherAssignment])
const runs = new Map([[survey.id, surveyRun], [review.id, reviewRun]])
const leadChat = chat(110, 'Survey lead', { taskId: survey.id })
const reviewChat = chat(111, 'Review lead', { taskId: review.id, pinnedAt: 1 })
const main = chat(120, 'Verify openings', { squadRunId: surveyRun.id })
const second = chat(121, 'Check schedule', { squadRunId: surveyRun.id, chat: { turn: 'idle' } })
const other = chat(122, 'Read issue', { squadRunId: reviewRun.id, sessionId: null })
const free = chat(130, 'Verify openings', { sessionId: null })
const child = chat(131, 'Delegated side chat', { parentConversationId: leadChat.id })
const state = {
  conversations: Object.fromEntries([leadChat, reviewChat, main, second, other, free, child].map((entry) => [entry.id, entry])),
  tasks: { [survey.id]: survey, [review.id]: review },
  squads: { [squad.id]: squad, [idle.id]: idle }
}
const project = (query = '', changes = state, latest = runs) => sidebarTeams(changes, latest, query, 'recent')
const surveyTree = (teams: ReturnType<typeof project>) => teams.flatMap(({ tasks }) => tasks).find(({ id }) => id === survey.id)

describe('Teams sidebar', () => {
  it('keeps concurrent runs, exact chat links and a run-only member with the same saved profile apart', () => {
    const teams = project()
    expect(teams.map((entry) => [entry.squad.id, entry.tasks.map(({ id, runId }) => [id, runId])])).toEqual([
      [idle.id, []], [squad.id, [[survey.id, surveyRun.id], [review.id, reviewRun.id]]]
    ])
    const [surveyTask, reviewTask] = teams[1]!.tasks
    expect(surveyTask?.lead).toMatchObject({ member: { id: lead.id }, chat: { id: leadChat.id, active: true } })
    expect(surveyTask?.members).toMatchObject([
      { id: worker.id, runOnly: false, works: [{ id: assigned.id, chat: { id: main.id, active: true } }] },
      { id: extra.id, runOnly: true, works: [{ id: queued.id, state: 'queued', chat: null }, { id: temporary.id, chat: { id: second.id, active: false } }] }
    ])
    expect(reviewTask?.members).toMatchObject([{ id: worker.id, works: [{ id: otherAssignment.id, chat: { id: other.id, active: false } }] }])
  })

  it('uses titles for search and refuses contradictory run and chat identities', () => {
    expect(project('Check schedule')[0]?.tasks.map(({ id }) => id)).toEqual([survey.id])
    expect(project('Assignment contents')).toEqual([])
    expect(project('Run contents')).toEqual([])
    const changes = {
      ...state,
      conversations: { ...state.conversations, [second.id]: { ...second, squadRunId: reviewRun.id } },
      tasks: { ...state.tasks, [review.id]: { ...review, squadId: idle.id } }
    }
    const only = project('', changes).find((entry) => entry.squad.id === squad.id)?.tasks
    expect(only?.map(({ id }) => id)).toEqual([survey.id])
    expect(only?.[0]?.members[1]?.works[1]?.chat).toBeNull()
    const cancelled = SquadRun.parse({ ...surveyRun, state: 'cancelled' })
    expect(project('', state, new Map([[survey.id, cancelled]])).every((team) => team.tasks.length === 0)).toBe(true)
  })

  it('keeps historical runs off the tree after Redo even while the old run is still cached', () => {
    const historical = SquadRun.parse({ ...surveyRun, state: 'review' })
    const reviewed = { ...survey, status: 'review' as const }
    const cached = new Map([[survey.id, historical], [review.id, reviewRun]])
    const withSurvey = (task: Task) => ({ ...state, tasks: { ...state.tasks, [survey.id]: task } })
    expect(surveyTree(project('', withSurvey(reviewed), cached))?.runId).toBe(historical.id)
    const redone = Task.parse({ ...survey, status: 'pending', attempts: [{ reason: null, branches: [], at: 202 }] })
    expect(surveyTree(project('', withSurvey(redone), cached))).toBeUndefined()
    const starting = { ...redone, status: 'running' as const }
    expect(surveyTree(project('', withSurvey(starting), runs))).toBeUndefined()
    const fresh = run(203, starting, [work(25, worker.id, null, 'queued')])
    expect(surveyTree(project('', withSurvey(starting), new Map([[survey.id, fresh]])))?.members[0]?.works)
      .toMatchObject([{ id: id(25), state: 'queued', chat: null }])
  })

  it('requires a matching host-local summary for a member or lead link', () => {
    const withSummary = (summary?: Conversation) => {
      const conversations = { ...state.conversations }
      if (summary) conversations[main.id] = summary
      else delete conversations[main.id]
      return { ...state, conversations }
    }
    for (const summary of [undefined, { ...free, id: main.id }, { ...main, squadRunId: reviewRun.id }, { ...main, taskId: review.id }]) {
      expect(surveyTree(project('', withSummary(summary)))?.members[0]?.works[0]?.chat).toBeNull()
    }
    expect(surveyTree(project('', withSummary(main)))?.members[0]?.works[0]?.chat?.id).toBe(main.id)
    const otherLead = { ...surveyRun, leaderConversationId: free.id }
    expect(surveyTree(project('', state, new Map([[survey.id, otherLead]])))?.lead?.chat).toBeNull()
  })

  it('validates the host and current work identity again when opening a linked chat', () => {
    const host = 'ssh:teams-sidebar-owner'
    const otherHost = 'ssh:teams-sidebar-foreign'
    const foreign = registerHost(otherHost)
    const local = registerHost(host)
    const foreignOnly = chat(132, 'Foreign conversation', { squadRunId: surveyRun.id })
    foreign.setState({ conversations: { [foreignOnly.id]: foreignOnly } })
    const original = { ...surveyRun, works: [...surveyRun.works, work(27, extra.id, foreignOnly.id, 'running')] }
    local.setState({ ...state, conversations: { ...state.conversations, [foreignOnly.id]: foreignOnly },
      rpc: fakeCore().rpc, teamSidebarRuns: { [original.id]: original, [reviewRun.id]: reviewRun } })
    const link = { id: main.id, memberId: worker.id, workId: assigned.id }
    try {
      expect(hostOf(foreignOnly.id)).toBe(otherHost)
      expect(local.getState().conversations[foreignOnly.id]).toBeUndefined()
      expect(teamChatOnHost(host, survey.id, original.id, link)).toBe(true)
      expect(teamChatOnHost(host, survey.id, original.id, { id: leadChat.id, memberId: lead.id })).toBe(true)
      expect(teamChatOnHost(host, survey.id, original.id, { ...link, memberId: extra.id })).toBe(false)
      expect(teamChatOnHost(host, survey.id, original.id, { id: foreignOnly.id, memberId: extra.id, workId: id(27) })).toBe(false)
      expect(teamChatOnHost(host, review.id, original.id, link)).toBe(false)
      local.setState({ teamSidebarRuns: { [original.id]: { ...original, works: [{ ...assigned, conversationId: second.id }] } } })
      expect(teamChatOnHost(host, survey.id, original.id, link)).toBe(false)
      local.setState({ conversations: { ...state.conversations, [main.id]: { ...free, id: main.id } }, teamSidebarRuns: { [original.id]: original } })
      expect(teamChatOnHost(host, survey.id, original.id, link)).toBe(false)
    } finally {
      removeHost(host)
      removeHost(otherHost)
    }
  })

  it('adds newly saved member identities to the current tree and roster search', () => {
    const added = SquadMember.parse({ ...worker, id: id(5), name: 'New roster member' })
    const updated = { ...state, squads: { ...state.squads, [squad.id]: { ...squad, members: [...squad.members, added] } } }
    for (const query of ['', added.name]) {
      expect(surveyTree(project(query, updated))?.members).toContainEqual({ id: added.id, name: added.name, capability: 'develop', runOnly: false, works: [] })
    }
  })

  it('marks one assignment current on a shared chat only when ownership is unambiguous', () => {
    const old = { ...assigned, state: 'failed' as const }
    const handoff = { ...temporary, conversationId: main.id, retryOf: old.id }
    const chatsOf = (works: SquadWork[]) => surveyTree(project('', state, new Map([[survey.id, { ...surveyRun, works }]])))?.members
      .flatMap(({ works }) => works.map(({ chat }) => chat))
    expect(chatsOf([old, handoff])).toMatchObject([
      { id: main.id, active: false, currentAssignment: false }, { id: main.id, active: true, currentAssignment: true }
    ])
    expect(chatsOf([assigned, handoff])).toMatchObject([
      { id: main.id, active: false, currentAssignment: false }, { id: main.id, active: false, currentAssignment: false }
    ])
  })

  it('keeps pinned tasks, unrelated chats and delegated side chats accessible', () => {
    const list: ListState = {
      ...state, squadRuns: { [surveyRun.id]: surveyRun, [reviewRun.id]: reviewRun },
      agentProfiles: {}, agentGroups: [], discussions: {}, pullRequests: {}, rpc: null, complete: true
    }
    const preferences = { pinnedAgentIds: [], pinnedProjects: [], conversationSidebarOrder: { projects: [], rows: {}, children: {} }, projectNames: {} }
    const arrange = (kinds: 'all' | 'conversations', query = '', hits: Parameters<typeof arrangePart>[0]['hits'] = null) => arrangePart({ state: list, rows: listRows(list, true), preferences, current: null, hits }, 'local', {
      by: 'project', sort: 'recent', kinds, showArchived: false, query, several: true
    })
    const allChats = arrange('all')
    expect(allChats.groups.flatMap((group) => group.items.map((item) => item.id))).toEqual([review.id, child.id, free.id])
    expect(allChats.teamTaskRows).toBe(1)
    expect(arrange('conversations').teams).toEqual([])
    const message = { stageId: 'search-stage', ref: 'search-message', role: 'user' as const }
    const hits = new Map([leadChat, free].map(({ id }) => [id, { conversationId: id, snippet: 'Matches window takeoff', message }]))
    expect(arrange('all', 'window takeoff', hits).groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([free.id, survey.id])
    expect(arrange('conversations', 'window takeoff', hits).groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([free.id])
  })
})
