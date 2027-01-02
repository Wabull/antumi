import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectRpc, Squad, SquadRun, SquadWork } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { arrangePart, listRows, listState, type ListView } from './conversation-list-hosts'
import { teamChatOnHost } from './conversation-teams'
import { startHostConnection } from './core-store'
import { coreOf, registerHost, removeHost } from './hosts'
import type { MessageHits } from './message-hits'
import { BOX, HERE, chat, fakeCore, task, uuid } from './test-two-hosts'

vi.mock('@antumi/protocol', async (original) => ({
  ...await original<typeof import('@antumi/protocol')>(),
  connectRpc: vi.fn()
}))
vi.mock('./core-endpoint', async (original) => ({
  ...await original<typeof import('./core-endpoint')>(),
  resolveCoreEndpoint: async () => ({ port: 1, token: 'test', pid: 1, protocolVersion: 20 })
}))

function fixture(n: number, name: string) {
  const lead = { id: uuid(n + 1), name: 'Lead', agent: 'codex' }
  const worker = { id: uuid(n + 2), name: 'Worker', agent: 'codex', capability: 'develop' }
  const squad = Squad.parse({ id: uuid(n + 3), name, members: [lead, worker], leaderId: lead.id, createdAt: 1, updatedAt: 1, archivedAt: null })
  const taskRow = task(n + 4, `${name} task`, { status: 'running', squadId: squad.id, conversationId: uuid(n + 5) })
  const leadChat = chat(n + 5, `${name} lead`, { taskId: taskRow.id })
  const memberChat = chat(n + 6, 'Check the plans', { squadRunId: uuid(n + 8), sessionId: 'first-session', chat: { turn: 'running' } })
  const otherChat = chat(n + 7, 'Independent chat')
  const work = SquadWork.parse({ id: uuid(n + 9), memberId: worker.id, conversationId: memberChat.id, capability: 'develop',
    state: 'running', instruction: 'Synthetic assignment', result: null, error: null, delivered: false, createdAt: 1, updatedAt: 1 })
  const run = SquadRun.parse({ id: uuid(n + 8), taskId: taskRow.id, squad, leaderConversationId: leadChat.id,
    state: 'running', works: [work], allowBypass: false, permissionMode: 'ask', summary: null, createdAt: 1, updatedAt: 1 })
  const replacement = { ...work, id: uuid(n + 10), retryOf: work.id, createdAt: 2, updatedAt: 2 }
  const handoff = SquadRun.parse({ ...run, updatedAt: 2, works: [{ ...work, state: 'cancelled', updatedAt: 2 }, replacement] })
  const freshTask = { ...taskRow, title: `${name} task after handoff`, updatedAt: taskRow.updatedAt + 1 }
  const first = { squad, task: taskRow, chats: [leadChat, memberChat, otherChat], run, work }
  const next = { ...first, task: freshTask, chats: [leadChat, { ...memberChat, sessionId: 'replacement-session' }, otherChat], run: handoff, work: replacement }
  return { first, next, otherChat, memberChat }
}

type Snapshot = ReturnType<typeof fixture>['first']

function socket({ squad, task, chats, run }: Snapshot, activeRuns: () => unknown = () => [run]) {
  const core = fakeCore({ 'squads.list': () => [squad], 'tasks.list': () => [task], 'conversations.list': () => chats,
    'squads.activeRuns': activeRuns }, ['squads', 'task-conversation-summaries'])
  let disconnect = () => {}
  const closed = new Promise<void>((resolve) => { disconnect = resolve })
  // Allow a read that was already in flight to resolve after the fake transport closes.
  return { ...core, rpc: { ...core.rpc, closed, close: disconnect } }
}

function delayedRuns() {
  let finish: (result: SquadRun[] | Error) => void = () => {}
  const result = new Promise<SquadRun[] | Error>((resolve) => { finish = resolve })
  return { result, finish }
}

const preferences = { pinnedAgentIds: [], pinnedProjects: [], conversationSidebarOrder: { projects: [], rows: {}, children: {} }, projectNames: {} }

function arrange(host: HostKey, query = '', hits: MessageHits | null = null, kinds: ListView['kinds'] = 'all') {
  const state = listState(coreOf(host).getState(), true)
  const several = host === BOX || coreOf(BOX).getState().rpc !== null
  return arrangePart({ state, rows: listRows(state, several), preferences, current: null, hits }, host,
    { by: 'none', sort: 'recent', kinds, showArchived: false, query, several })
}

function canOpen(host: HostKey, { task, run, work }: Snapshot) {
  return work.conversationId !== null && teamChatOnHost(host, run.squad.id, { id: task.id, runId: run.id }, work.conversationId,
    { memberId: work.memberId, workId: work.id })
}

function view(host: HostKey, snapshot: Snapshot) {
  const part = arrange(host)
  const tree = part.teams.flatMap(({ tasks }) => tasks).find(({ id }) => id === snapshot.task.id)
  const links = tree?.assignments.flatMap(({ work, chat }) => chat ? [{ work, chat }] : []) ?? []
  const ordinaryTask = part.groups.flatMap(({ items }) => items).find(({ id }) => id === snapshot.task.id)
  return {
    ordinaryTaskTitle: ordinaryTask?.kind === 'task' ? ordinaryTask.task.title : null,
    canOpen: canOpen(host, snapshot),
    currentWork: links.map(({ work }) => work.id),
    workWithActivity: links.filter(({ chat }) => chat.sessionId && chat.chat?.turn === 'running').map(({ work }) => work.id)
  }
}

const ungrouped = (title: string) => ({ ordinaryTaskTitle: title, canOpen: false, currentWork: [], workWithActivity: [] })
const lastKnown = ({ work }: Snapshot) => ({ ordinaryTaskTitle: null, canOpen: true, currentWork: [work.id], workWithActivity: [work.id] })

describe('Teams sidebar on reconnect', () => {
  const stop: (() => void)[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', {})
    vi.mocked(connectRpc).mockReset()
  })

  afterEach(async () => {
    for (const close of stop.splice(0)) close()
    await vi.advanceTimersByTimeAsync(0)
    removeHost(BOX)
    removeHost(HERE)
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function start(host: HostKey) {
    registerHost(host)
    stop.push(startHostConnection(host))
  }

  it.each(['pending', 'failed'])('keeps the last known team rows and Other chats when the new run read is %s', async (result) => {
    const { first, next, otherChat, memberChat } = fixture(100, 'Survey')
    const other = fixture(200, 'Review').first
    const initial = socket(first)
    const independent = socket(other)
    const runs = delayedRuns()
    const reconnect = socket(next, () => runs.result)
    vi.mocked(connectRpc).mockResolvedValueOnce(initial.rpc).mockResolvedValueOnce(independent.rpc).mockResolvedValueOnce(reconnect.rpc)
    start(HERE)
    await vi.advanceTimersByTimeAsync(0)
    start(BOX)
    await vi.advanceTimersByTimeAsync(0)
    expect(view(HERE, first)).toMatchObject({ ordinaryTaskTitle: null, canOpen: true, currentWork: [first.work.id], workWithActivity: [first.work.id] })
    expect(view(BOX, other)).toMatchObject({ canOpen: true, workWithActivity: [other.work.id] })

    initial.rpc.close()
    await vi.advanceTimersByTimeAsync(0)
    const offline = view(HERE, first)
    await vi.advanceTimersByTimeAsync(1000)
    expect(reconnect.methods()).toContain('squads.activeRuns')
    expect(coreOf(HERE).getState().tasks[next.task.id]).toEqual(next.task)
    expect(coreOf(HERE).getState().conversations[memberChat.id]?.sessionId).toBe('replacement-session')
    if (result === 'failed') {
      runs.finish(new Error('run refresh failed'))
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(coreOf(HERE).getState().squadRuns[first.run.id]).toEqual(first.run)
    const hits: MessageHits = new Map([[otherChat.id, { conversationId: otherChat.id, snippet: 'Ordinary message match',
      message: { stageId: 'stage', ref: 'message-ref', role: 'user' } }]])
    for (const kinds of ['all', 'conversations'] as const) {
      expect(arrange(HERE, 'message match', hits, kinds).groups.flatMap(({ items }) => items.map(({ id }) => id))).toEqual([otherChat.id])
    }
    expect(reconnect.methods().filter((method) => /^conversations\./.test(method))).toEqual(['conversations.list'])
    expect(view(BOX, other)).toMatchObject({ canOpen: true, currentWork: [other.work.id], workWithActivity: [other.work.id] })
    expect(view(HERE, first)).toEqual(lastKnown(first))
    expect(offline).toEqual(lastKnown(first))

    if (result === 'pending') {
      runs.finish([next.run])
      await vi.advanceTimersByTimeAsync(0)
      expect(view(HERE, next)).toMatchObject({ ordinaryTaskTitle: null, canOpen: true, currentWork: [next.work.id], workWithActivity: [next.work.id] })
    }
  })

  it('keeps late replies of an earlier connection and older runs of a task out of the team', async () => {
    const { first, next } = fixture(100, 'Survey')
    const previous = delayedRuns()
    const current = delayedRuns()
    const initial = socket(first)
    const stalled = socket(first, () => previous.result)
    const fresh = socket(next, () => current.result)
    vi.mocked(connectRpc).mockResolvedValueOnce(initial.rpc).mockResolvedValueOnce(stalled.rpc).mockResolvedValueOnce(fresh.rpc)
    start(HERE)
    await vi.advanceTimersByTimeAsync(0)
    initial.rpc.close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(stalled.methods()).toContain('squads.activeRuns')
    stalled.rpc.close()
    await vi.advanceTimersByTimeAsync(0)
    const offline = view(HERE, first)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fresh.methods()).toContain('squads.activeRuns')

    // Make a late read observable independently of the run that was originally cached.
    coreOf(HERE).setState({ squadRuns: {} })
    previous.finish([first.run])
    await vi.advanceTimersByTimeAsync(0)
    expect(coreOf(HERE).getState().squadRuns).toEqual({})
    expect(view(HERE, first)).toEqual(ungrouped(next.task.title))

    current.finish([next.run])
    await vi.advanceTimersByTimeAsync(0)
    expect(canOpen(HERE, next)).toBe(true)
    // The task inspector merges the task's earlier runs into the same store.
    const earlier = { ...first.run, id: uuid(150), createdAt: 0 }
    coreOf(HERE).setState((state) => ({ squadRuns: { ...state.squadRuns, [earlier.id]: earlier } }))
    expect(view(HERE, next)).toMatchObject({ canOpen: true, currentWork: [next.work.id], workWithActivity: [next.work.id] })
    expect(offline).toEqual(lastKnown(first))
  })
})
