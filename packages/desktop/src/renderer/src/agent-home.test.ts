import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentProfile, Conversation, createRpcClient, RpcRequest, type RpcConnection } from '@antumi/protocol'
import { agentHome, openAgentHome, resetAgentHome } from './agent-home'
import { pendingChatFind, requestChatFind } from './chat-find-requests'
import { useConfirmDialog } from './confirm-dialog'
import type { HostStore } from './host-store'
import { hostOf, registerHost, removeHost } from './hosts'
import { useWindow } from './window-store'
import { openPinnedAgent } from './pinned-agents'
import { TEST_HOST, testCore } from './test-host'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const chat = (n: number, profile: AgentProfile) => Conversation.parse({
  id: id(n), title: profile.name, titleLocked: true, agent: profile.agent, profile, workspacePath: '/project',
  projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: n, updatedAt: n
})
const agent = AgentProfile.parse({ id: id(1), name: '值班', agent: 'claude', capability: 'develop', archivedAt: null, createdAt: 1, updatedAt: 1 })
const settled: AgentProfile = { ...agent, homeConversationId: id(10) }
const COPIED_HOST = 'ssh:copied-home'

// A core that keeps home conversations, answering each call with what `answer` gives for it.
function connect(answer: (method: string) => unknown, store: HostStore = testCore): string[] {
  const called: string[] = []
  const client = createRpcClient((frame) => {
    const request = RpcRequest.parse(JSON.parse(frame))
    called.push(request.method)
    queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: answer(request.method) })))
  })
  const rpc: RpcConnection = { ...client, features: ['agent-home'], close() {}, closed: new Promise(() => {}) }
  store.setState({ rpc })
  return called
}

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  testCore.setState({ agentProfiles: { [agent.id]: agent } })
})

afterEach(() => {
  removeHost(COPIED_HOST)
  requestChatFind('', '')
})

describe('an agent\'s home conversation', () => {
  it('is the one the agent names while it is one still', () => {
    const home = chat(10, settled)
    expect(agentHome(settled, { [home.id]: home })).toEqual(home)
    expect(agentHome(agent, { [home.id]: home })).toBeNull()
    expect(agentHome(settled, {})).toBeNull()
    expect(agentHome(settled, { [home.id]: { ...home, archivedAt: 20 } })).toBeNull()
    expect(agentHome({ ...settled, agent: 'codex' }, { [home.id]: home })).toBeNull()
  })

  it('opens the one known here without asking core, and has core open one where there is none', async () => {
    const home = chat(10, settled)
    const called = connect(() => home)
    await openAgentHome(TEST_HOST, agent.id)
    expect(called).toEqual(['agentProfiles.openHome'])
    expect(testCore.getState()).toMatchObject({ agentProfiles: { [agent.id]: { homeConversationId: home.id } } })
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: home.id })
    useWindow.setState({ selectedConversationId: null })
    await openAgentHome(TEST_HOST, agent.id)
    expect(called).toEqual(['agentProfiles.openHome'])
    expect(useWindow.getState().selectedConversationId).toBe(home.id)
  })

  it('leaves the selected chat alone when a second host returns a copied Home ID', async () => {
    const home = { ...chat(10, settled), title: 'Local Home history', sessionId: 'local-history' }
    const copied = { ...home, title: 'Remote Home history', sessionId: 'remote-history' }
    const selected = chat(11, agent)
    const remote = registerHost(COPIED_HOST)
    testCore.setState({ agentProfiles: { [agent.id]: settled }, conversations: { [home.id]: home, [selected.id]: selected } })
    remote.setState({ agentProfiles: { [agent.id]: settled }, conversations: { [copied.id]: copied } })
    useWindow.setState({ selectedConversationId: selected.id })
    const called = connect(() => copied, remote)
    expect(remote.getState().conversations[copied.id]).toBeUndefined()
    expect(hostOf(copied.id)).toBe(TEST_HOST)
    const opened = await openAgentHome(COPIED_HOST, agent.id)
    expect(called).toEqual(['agentProfiles.openHome'])
    expect(opened).toBeNull()
    expect(useWindow.getState().selectedConversationId).toBe(selected.id)
    expect(testCore.getState().conversations[home.id]).toEqual(home)
    expect(remote.getState().conversations[copied.id]).toBeUndefined()
  })

  it('opens a newly created second-host Home with a distinct ID', async () => {
    const local = chat(10, settled)
    const fresh = chat(12, agent)
    const remote = registerHost(COPIED_HOST)
    testCore.setState({ agentProfiles: { [agent.id]: settled }, conversations: { [local.id]: local } })
    remote.setState({ agentProfiles: { [agent.id]: agent } })
    const called = connect(() => fresh, remote)
    expect(await openAgentHome(COPIED_HOST, agent.id)).toBe(fresh.id)
    expect(hostOf(fresh.id)).toBe(COPIED_HOST)
    expect(useWindow.getState().selectedConversationId).toBe(fresh.id)
    expect(await openAgentHome(COPIED_HOST, agent.id)).toBe(fresh.id)
    expect(called).toEqual(['agentProfiles.openHome'])
  })

  it('opens the exact host and message match, leaving copied and superseded results alone', async () => {
    const local = chat(10, settled)
    const other = { ...settled, homeConversationId: id(12) }
    const remoteHome = chat(12, other)
    const remote = registerHost(COPIED_HOST)
    testCore.setState({ agentProfiles: { [agent.id]: settled }, conversations: { [local.id]: local } })
    const message = { stageId: 'remote-stage', ref: 'remote-ref', role: 'assistant' as const }
    const match = { query: 'needle', hit: { conversationId: remoteHome.id, snippet: 'Found needle in Home', message } }
    remote.setState({ agentProfiles: { [agent.id]: other }, conversations: { [remoteHome.id]: remoteHome } })
    expect(await openAgentHome(COPIED_HOST, agent.id, match)).toBe(remoteHome.id)
    expect(hostOf(useWindow.getState().selectedConversationId)).toBe(COPIED_HOST)
    expect(pendingChatFind(remoteHome.id)).toMatchObject({ query: 'needle', target: { role: 'assistant' } })
    expect(pendingChatFind(remoteHome.id)?.target?.entryKey).toContain('remote-ref')
    const copiedMatch = { ...match, hit: { ...match.hit, conversationId: local.id } }
    expect(await openAgentHome(COPIED_HOST, agent.id, copiedMatch)).toBeNull()
    expect(pendingChatFind(local.id)).toBeNull()
    expect(useWindow.getState().selectedConversationId).toBe(remoteHome.id)
  })

  it('is where a pinned agent opens, an unsent draft for it left in front', async () => {
    const home = chat(10, settled)
    const latest = chat(11, agent)
    connect(() => home)
    testCore.setState({ conversations: { [latest.id]: latest } })
    openPinnedAgent(TEST_HOST, agent.id)
    await expect.poll(() => useWindow.getState().selectedConversationId).toBe(home.id)
    useWindow.setState({ section: 'conversations', conversationDraft: true, selectedConversationId: null, draftProfileId: agent.id })
    openPinnedAgent(TEST_HOST, agent.id)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(useWindow.getState()).toMatchObject({ conversationDraft: true, selectedConversationId: null })
  })

  it('is opened anew only once the user says so', async () => {
    const first = chat(10, settled)
    const second = chat(12, { ...settled, homeConversationId: id(12) })
    testCore.setState({ agentProfiles: { [agent.id]: settled }, conversations: { [first.id]: first } })
    const called = connect(() => second)
    const refused = resetAgentHome(TEST_HOST, agent.id)
    useConfirmDialog.getState().asking?.answer(false)
    await refused
    expect(called).toEqual([])
    const agreed = resetAgentHome(TEST_HOST, agent.id)
    useConfirmDialog.getState().asking?.answer(true)
    await agreed
    expect(called).toEqual(['agentProfiles.resetHome'])
    expect(testCore.getState()).toMatchObject({ agentProfiles: { [agent.id]: { homeConversationId: second.id } } })
    expect(useWindow.getState()).toMatchObject({ selectedConversationId: second.id })
  })
})
