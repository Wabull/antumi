import { container, elements } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentProfile, Squad, SquadRun, SquadWork, Task, type Conversation } from '@antumi/protocol'
import { ConversationList } from './components/ConversationList'
import { arrangePart, listRows, listState, type ListState } from './conversation-list-hosts'
import { openTeamHome, sidebarTeams, teamChatOnHost, teamHomeOnHost, teamReorderNames, type SidebarTeam } from './conversation-teams'
import { coreOf, hostOf, registerHost, removeHost } from './hosts'
import { setLocale } from './i18n'
import { usePreferences } from './preferences'
import { AGENT_GROUP_ORDER_SCOPE, TEAM_ORDER_SCOPE } from './sidebar-order'
import { BOX, HERE, byId, chat, fakeCore, task, uuid as id } from './test-two-hosts'
import { useWindow } from './window-store'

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
const running = { ...assigned, state: 'running' as const }
const runningRun = { ...surveyRun, summary: null, works: [running] }
const unrelatedApproval = { ...main, squadRunId: undefined }

describe('Teams sidebar', () => {
  it('reserves ordinary grip names and assigns stable fallbacks among same-host Teams', () => {
    setLocale('en')
    const unavailable = { home: null, firstHome: null, tasks: [] }
    const delivery = { ...squad, name: 'Delivery' }
    const teams: SidebarTeam[] = [
      { ...unavailable, squad: delivery, home: { ...home, title: 'Amber Home' } },
      { ...unavailable, squad: { ...delivery, id: idle.id }, firstHome: { ...profile, name: 'Jade' } },
      { ...unavailable, squad: { ...delivery, id: id(13) } },
      { ...unavailable, squad: { ...squad, id: id(14), name: 'Delivery (Amber  Home)' } },
      { ...unavailable, squad: { ...squad, id: id(15), name: 'Delivery (Team  1)' } }
    ]
    const names = new Map([[squad.id, 'Delivery (Team 2)'], [idle.id, 'Delivery (Jade)'], [id(13), 'Delivery (Team 3)']])
    expect(teamReorderNames(teams)).toEqual(names)
    expect(teamReorderNames([...teams].reverse())).toEqual(names)
  })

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

  it('includes acceptance waits and paused work, and excludes terminal and Redo history', () => {
    const reviewed = { ...survey, status: 'review' as const }
    const historical = { ...surveyRun, state: 'review' as const }
    const withTask = (task: Task) => ({ ...state, tasks: byId(task, secondTask) })
    const withRun = (run: SquadRun) => new Map([[survey.id, run], [secondTask.id, secondRun]])
    expect(surveyTree(project('', withTask(reviewed), withRun(historical)))?.assignments).toEqual([])
    expect(surveyTree(project('', state, withRun({ ...surveyRun, state: 'paused' })))?.assignments).toEqual([])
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
    for (const part of [arrange('all', '', null, paused), arrange('all', 'invoice number', hits, paused)]) {
      expect(part.teams.flatMap(({ tasks }) => tasks.map(({ id }) => id))).toContain(survey.id)
      expect(part.groups.flatMap(({ items }) => items.map(({ id }) => id))).not.toContain(survey.id)
    }
  })

  it('applies the Manual Team header order independently of group order and row ownership', () => {
    const list: ListState = {
      ...state, squadRuns: byId(surveyRun, secondRun), agentGroups: [], discussions: {}, pullRequests: {}, complete: true
    }
    const preferences = { pinnedAgentIds: [], pinnedProjects: [], projectNames: {}, conversationSidebarOrder: { projects: [], children: {}, rows: {
      [TEAM_ORDER_SCOPE]: [squad.id, idle.id], [AGENT_GROUP_ORDER_SCOPE]: [idle.id, squad.id]
    } } }
    const arrange = (sort: 'manual' | 'title', query = '') => arrangePart({
      state: list, rows: listRows(list, true), preferences, current: null, hits: null
    }, HERE, { by: 'none', sort, kinds: 'all', showArchived: false, query, several: true })
    const manual = arrange('manual')
    expect(manual.scopes.get(TEAM_ORDER_SCOPE)).toEqual([squad.id, idle.id])
    expect(manual.teams.map(({ squad }) => squad.id)).toEqual([squad.id, idle.id])
    expect(arrange('title').teams.map(({ squad }) => squad.id)).toEqual([idle.id, squad.id])
    expect(arrange('manual', 'coordinator').scopes.has(TEAM_ORDER_SCOPE)).toBe(false)
    expect(manual.teams[0]).toMatchObject({ home: { id: home.id }, tasks: [{ id: survey.id }, { id: secondTask.id }] })
    expect(manual.groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual(arrange('title').groups.flatMap(({ items }) => items.map(({ id }) => id)))
  })
})

describe('status on Teams task rows', () => {
  beforeEach(() => setLocale('en'))

  function status(run: SquadRun, conversations: ListState['conversations'], task = survey) {
    const rows = listRows({ ...state, conversations, tasks: byId(task), squadRuns: byId(run),
      agentGroups: [], discussions: {}, pullRequests: {}, complete: true }, false)
    const item = rows.items.find(({ id }) => id === task.id)
    return item?.kind === 'task' ? item.team : undefined
  }

  it('keeps the native assignment state when the chat summary is missing or contradictory', () => {
    for (const summary of [undefined, unrelatedApproval, { ...main, squadRunId: secondRun.id }, { ...main, taskId: secondTask.id }, { ...main, id: free.id }]) {
      const conversations = { ...byId(leadChat), ...(summary && { [main.id]: summary }) }
      expect(status(runningRun, conversations)).toEqual({ label: 'Team working', glyph: 'running' })
      expect(status({ ...runningRun, works: [assigned] }, conversations)).toEqual({ label: 'Needs input', glyph: 'awaiting' })
    }
    expect(status({ ...runningRun, works: [queued] }, byId(leadChat))).toEqual({ label: 'Queued', glyph: 'idle' })
    expect(status({ ...runningRun, works: [assigned] }, byId(leadChat, { ...main, chat: { turn: 'running' } })))
      .toEqual({ label: 'Needs input', glyph: 'awaiting' })
  })

  it('uses only the current chat owner for approvals after a handoff', () => {
    const replacement = { ...temporary, retryOf: running.id, conversationId: main.id }
    const conversations = byId(leadChat, main)
    const handoff = { ...runningRun, works: [running, replacement], squad: surveyRun.squad }
    expect(status(handoff, conversations)).toEqual({ label: 'Team working', glyph: 'running' })
    expect(status({ ...handoff, works: [{ ...running, state: 'cancelled' }, replacement] }, conversations))
      .toEqual({ label: 'Needs approval', glyph: 'awaiting' })
    expect(status(runningRun, byId(leadChat, main))).toEqual({ label: 'Needs approval', glyph: 'awaiting' })
    expect(status({ ...runningRun, leaderConversationId: free.id }, byId(leadChat, main))).toEqual({ label: 'Team working', glyph: 'running' })
    expect(status({ ...runningRun, state: 'review' }, conversations, { ...survey, status: 'review' }))
      .toEqual({ label: 'Awaiting review', glyph: 'idle' })
  })

  it('draws the verified Teams label and glyph while keeping both ordinary views as before', () => {
    const core = registerHost(HERE)
    const { node, element } = container()
    const root = createRoot(element)
    core.setState({ ...state, conversations: byId(home, leadChat, unrelatedApproval), tasks: byId(survey),
      connection: 'connected', attentionSummaryMode: 'complete', attentionSummaryLoading: false,
      squadRuns: byId(runningRun), teamSidebarRuns: byId(runningRun) })
    useWindow.setState({ section: 'tasks', selectedId: survey.id })
    usePreferences.setState({ conversationGroup: 'team' })
    const rowStatus = () => {
      const [row] = elements(node, (element) => element.getAttribute('data-task-id') === survey.id)
      if (!row) throw new Error('Missing native task row')
      return {
        status: elements(row, (element) => element.getAttribute('class') === 'conversation-standing-word')[0]?.textContent,
        glyph: elements(row, (element) => element.getAttribute('data-glyph') !== null)[0]?.getAttribute('data-glyph')
      }
    }
    try {
      act(() => root.render(createElement(ConversationList)))
      expect(rowStatus()).toEqual({ status: 'Team working', glyph: 'running' })
      expect(elements(node, (element) => element.nodeName === 'BUTTON' && element.getAttribute('data-conversation-id') === main.id
        && element.getAttribute('class') === 'sidebar-team-assignment')).toHaveLength(0)
      for (const conversationGroup of ['none', 'profile'] as const) {
        act(() => usePreferences.setState({ conversationGroup }))
        expect(rowStatus()).toEqual({ status: 'Needs approval', glyph: 'awaiting' })
      }
      act(() => {
        usePreferences.setState({ conversationGroup: 'team' })
        core.setState({ conversations: byId(home, leadChat, main) })
      })
      expect(rowStatus()).toEqual({ status: 'Needs approval', glyph: 'awaiting' })
      expect(elements(node, (element) => element.nodeName === 'BUTTON' && element.getAttribute('class') === 'sidebar-team-assignment')[0]
        ?.getAttribute('data-conversation-id')).toBe(main.id)
    } finally {
      act(() => root.unmount())
      removeHost(HERE)
      usePreferences.setState(usePreferences.getInitialState(), true)
      useWindow.setState(useWindow.getInitialState(), true)
    }
  })
})

describe('grouping by team', () => {
  it('groups by project where no team is saved', () => {
    const core = registerHost(HERE)
    const { node, element } = container()
    const root = createRoot(element)
    usePreferences.setState({ conversationGroup: 'team' })
    const teams = () => elements(node, (element) => element.getAttribute('class') === 'sidebar-teams').length
    try {
      core.setState({ ...state, squads: {}, connection: 'connected', attentionSummaryMode: 'complete', attentionSummaryLoading: false })
      act(() => root.render(createElement(ConversationList)))
      expect(teams()).toBe(0)
      act(() => core.setState({ squads: byId(idle) }))
      expect(teams()).toBe(1)
    } finally {
      act(() => root.unmount())
      removeHost(HERE)
      usePreferences.setState(usePreferences.getInitialState(), true)
    }
  })
})

describe('opening the first Home from a saved team', () => {
  const freshLead = { ...profile, name: 'Saved coordinator', homeConversationId: null }
  const freshHome = chat(141, 'Remote coordinator Home', { agent: 'codex', profile: freshLead })
  const localChat = chat(142, 'Local selection')
  const features = ['agent-home', 'squads']

  beforeEach(() => {
    registerHost(HERE).setState({ agentProfiles: byId(profile), conversations: byId(home, localChat) })
    registerHost(BOX).setState({ connection: 'connected', squads: byId(idle), agentProfiles: byId(freshLead) })
    useWindow.setState({ section: 'conversations', selectedConversationId: localChat.id })
  })
  afterEach(() => {
    removeHost(BOX)
    removeHost(HERE)
    useWindow.setState(useWindow.getInitialState(), true)
  })

  it('offers a searchable first Home to a zero-work team and opens it on that host only after activation', async () => {
    const remote = coreOf(BOX)
    const core = fakeCore({ 'agentProfiles.openHome': () => freshHome }, features)
    remote.setState({ rpc: core.rpc })
    expect(project(freshLead.name, remote.getState(), new Map())[0]).toMatchObject({
      squad: { id: idle.id }, home: null, firstHome: { id: freshLead.id }, tasks: []
    })
    expect(core.asked).toEqual([])
    expect(await openTeamHome(HERE, idle.id, freshLead.id)).toBeNull()
    expect(await openTeamHome(BOX, idle.id, freshLead.id)).toBe(freshHome.id)
    expect(core.asked).toEqual([{ method: 'agentProfiles.openHome', params: { id: freshLead.id } }])
    expect(useWindow.getState().selectedConversationId).toBe(freshHome.id)
    expect(teamHomeOnHost(BOX, idle.id, freshHome.id)).toBe(true)
    expect(teamHomeOnHost(BOX, idle.id, home.id)).toBe(false)
    expect(coreOf(HERE).getState().agentProfiles[profile.id]?.homeConversationId).toBe(home.id)
    expect(project('', remote.getState(), new Map())[0]).toMatchObject({ home: { id: freshHome.id }, firstHome: null })
  })

  it('leaves unavailable leads and unresolved or contradictory Home pointers inert', async () => {
    const core = fakeCore({ 'agentProfiles.openHome': () => freshHome }, features)
    const remote = coreOf(BOX)
    const state = { ...remote.getState(), rpc: core.rpc }
    const withoutLead = { ...idle, members: idle.members.map((member) => member.id === lead.id ? { ...member, profileId: undefined } : member) }
    const conflict = { ...freshHome, taskId: survey.id }
    for (const changes of [
      { connection: 'connecting' as const }, { rpc: fakeCore({}, ['squads']).rpc }, { rpc: null },
      { agentProfiles: {} }, { squads: byId(withoutLead) }, { agentProfiles: byId({ ...freshLead, archivedAt: 2 }) },
      { agentProfiles: byId({ ...freshLead, audience: 'channels' as const }) },
      { agentProfiles: byId({ ...freshLead, homeConversationId: home.id }) },
      { agentProfiles: byId({ ...freshLead, homeConversationId: conflict.id }), conversations: byId(conflict) }
    ]) {
      remote.setState({ ...state, ...changes })
      expect(project('', remote.getState(), new Map())[0]).toMatchObject({ home: null, firstHome: null })
      expect(await openTeamHome(BOX, idle.id, freshLead.id)).toBeNull()
    }
    expect(core.asked).toEqual([])
    expect(useWindow.getState().selectedConversationId).toBe(localChat.id)
  })

  it.each([HERE, BOX])('rejects a Home ID already held by the other host when requested on %s', async (host) => {
    const owner = host === HERE ? BOX : HERE
    const connection = fakeCore({ 'agentProfiles.openHome': () => freshHome }, features)
    const requested = coreOf(host)
    requested.setState({ rpc: connection.rpc, connection: 'connected', squads: byId(idle), agentProfiles: byId(freshLead), conversations: {} })
    coreOf(owner).setState({ conversations: byId(localChat, freshHome), squads: {} })
    expect(await openTeamHome(host, idle.id, freshLead.id)).toBeNull()
    expect(connection.methods()).toEqual(['agentProfiles.openHome'])
    expect(hostOf(freshHome.id)).toBe(owner)
    expect(requested.getState().agentProfiles[freshLead.id]?.homeConversationId).toBeNull()
    expect(useWindow.getState().selectedConversationId).toBe(localChat.id)
    expect(hostOf(localChat.id)).toBe(owner)
  })

  it('waits for a response from the same connection and still-current lead', async () => {
    const remote = coreOf(BOX)
    const baseline = remote.getState()
    for (const changes of [
      { rpc: fakeCore({}, features).rpc },
      { squads: byId({ ...idle, leaderId: worker.id }) },
      { agentProfiles: byId({ ...freshLead, homeConversationId: id(143) }) }
    ]) {
      const ready = Promise.withResolvers<Conversation>()
      const core = fakeCore({ 'agentProfiles.openHome': () => ready.promise }, features)
      remote.setState({ ...baseline, rpc: core.rpc })
      const opened = openTeamHome(BOX, idle.id, freshLead.id)
      expect(core.methods()).toEqual(['agentProfiles.openHome'])
      remote.setState(changes)
      ready.resolve(freshHome)
      expect(await opened).toBeNull()
      expect(hostOf(freshHome.id)).toBeNull()
      expect(useWindow.getState().selectedConversationId).toBe(localChat.id)
    }
  })

  it('uses the exact reply when Core announces its new pointer first', async () => {
    const remote = coreOf(BOX)
    const pending = Promise.withResolvers<Conversation>()
    remote.setState({ rpc: fakeCore({ 'agentProfiles.openHome': () => pending.promise }, features).rpc })
    const opened = openTeamHome(BOX, idle.id, freshLead.id)
    remote.setState({ agentProfiles: byId({ ...freshLead, homeConversationId: freshHome.id }) })
    pending.resolve(freshHome)
    expect(await opened).toBe(freshHome.id)
    expect(hostOf(freshHome.id)).toBe(BOX)
    expect(useWindow.getState().selectedConversationId).toBe(freshHome.id)
  })
})
