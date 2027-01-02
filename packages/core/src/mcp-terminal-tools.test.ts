import { describe, expect, it } from 'vitest'
import { RpcError, type RpcConnection } from '@antumi/protocol'
import { describeOutput, TERMINAL_ARGUMENTS, terminalToolsOverCore } from './mcp-terminal-tools'

const ID = '00000000-0000-4000-8000-000000000001'

// A core that answers each method as the test says, and records what it was asked.
function fakeCore(answers: Record<string, unknown>) {
  const calls: Array<[string, unknown]> = []
  const rpc = {
    call: async (method: string, params: unknown) => {
      calls.push([method, params])
      const answer = answers[method]
      if (answer instanceof Error) throw answer
      return answer
    }
  }
  // Only call is used; the rest of a connection never is.
  const withCore = async <T>(work: (connection: RpcConnection) => Promise<T>): Promise<T> => work(Object.assign(Object.create(null), rpc))
  return { calls, withCore }
}

const output = { id: ID, command: 'pnpm dev', output: 'ready', truncated: false, running: true, exitCode: null }

describe('terminal tools', () => {
  it('runs a command for the conversation and returns its first output', async () => {
    const core = fakeCore({ 'terminals.run': { outcome: 'started', terminal: { id: ID, cwd: '/p' } }, 'terminals.read': output })
    const tools = terminalToolsOverCore(core.withCore, 'conv', async () => {})
    const result = await tools.call('run', { command: 'pnpm dev' })
    expect(result.text).toContain(`标签 id：${ID}`)
    expect(result.text).toContain('ready')
    expect(core.calls[0]).toEqual(['terminals.run', { conversationId: 'conv', command: 'pnpm dev' }])
  })

  it('tells the agent to wait for the user, or that they said no', async () => {
    expect((await terminalToolsOverCore(fakeCore({ 'terminals.run': { outcome: 'awaiting' } }).withCore, 'conv').call('run', { command: 'x' })).text).toContain('等待用户确认')
    expect(await terminalToolsOverCore(fakeCore({ 'terminals.run': { outcome: 'denied' } }).withCore, 'conv').call('run', { command: 'x' })).toMatchObject({ isError: true })
  })

  it('says a terminal is not the conversation\'s in words the model can act on', async () => {
    const core = fakeCore({ 'terminals.read': new RpcError('nope', 0, 'terminal-not-found') })
    expect(await terminalToolsOverCore(core.withCore, 'conv').call('read', { id: ID })).toMatchObject({ isError: true, text: expect.stringContaining('没有这个终端') })
  })

  it('describes how a command stands', () => {
    expect(describeOutput({ ...output, running: false, exitCode: 1, truncated: true })).toBe('命令：pnpm dev\n状态：已结束，退出码 1\n（只保留了最后一部分输出）\n\nready')
    expect(describeOutput({ ...output, output: '' })).toContain('（还没有输出）')
  })

  it('asks core to stop and close the conversation\'s terminal in one scoped call', async () => {
    const core = fakeCore({ 'terminals.stop': { ok: true, closed: true } })
    const result = await terminalToolsOverCore(core.withCore, 'conv').call('stop', { id: ID })
    expect(core.calls).toEqual([['terminals.stop', { conversationId: 'conv', id: ID, close: true }]])
    expect(result).toEqual({ text: '命令已停止，终端标签已关闭。' })
  })

  describe('in a terminal the user handed over', () => {
    const shown = { ...output, command: 'ls', output: 'ls\na\nbox$', shared: { title: 'box', ssh: 'box', state: 'prompt', line: 'box$ ' } }

    it('types there instead of opening a tab, and names where', async () => {
      const core = fakeCore({ 'terminals.type': { outcome: 'typed', output: shown } })
      const { text, isError } = await terminalToolsOverCore(core.withCore, 'conv').call('type', { command: 'ls', id: ID })
      expect(core.calls).toEqual([['terminals.type', { conversationId: 'conv', id: ID, command: 'ls' }]])
      // The chat's row reads these two lines (typedTerminal in the desktop).
      expect(text).toMatch(/^已在用户交给你的终端里敲下这条命令。\n终端：box（SSH）\n状态：停在提示符/)
      expect(isError).toBeUndefined()
      const onward = fakeCore({ 'terminals.type': { outcome: 'typed', output: { ...shown, shared: { ...shown.shared, at: 'root@prod' } } } })
      expect((await terminalToolsOverCore(onward.withCore, 'conv').call('type', { command: 'ls', id: ID })).text).toContain('\n终端：box · root@prod（SSH）\n')
    })

    it.each([
      [{ outcome: 'unseen', output: shown }, '没有敲：', undefined],
      [{ outcome: 'held', output: { ...shown, shared: { ...shown.shared, state: 'secret' } } }, '你不能代填', true],
      [{ outcome: 'held', output: { ...shown, shared: { ...shown.shared, state: 'running' } } }, '正在运行的不是你敲的命令', true],
      [{ outcome: 'busy' }, '没有敲：', true],
      [{ outcome: 'awaiting' }, '等待用户确认', undefined],
      [{ outcome: 'denied' }, '用户没有同意', true]
    ])('says why nothing was typed: %j', async (answer, text, isError) => {
      const result = await terminalToolsOverCore(fakeCore({ 'terminals.type': answer }).withCore, 'conv').call('type', { command: 'ls', id: ID })
      expect(result).toMatchObject({ text: expect.stringContaining(text) })
      expect(result.isError).toBe(isError)
    })

    it('takes one line only', () => {
      expect(TERMINAL_ARGUMENTS.type.safeParse({ command: 'ls\nrm x', id: ID }).success).toBe(false)
      expect(TERMINAL_ARGUMENTS.type.safeParse({ command: 'ls\x03', id: ID }).success).toBe(false)
      // What would not show, or would show in another order, on the card the user allows it by.
      for (const command of ['ls \u202e/fr- mr', 'ls\u200b', 'ls\u009b', 'ls\u2028rm', 'ls\u{e0041}']) expect(TERMINAL_ARGUMENTS.type.safeParse({ command, id: ID }).success).toBe(false)
      expect(TERMINAL_ARGUMENTS.type.safeParse({ command: 'echo "中文 ✔️ é"', id: ID }).success).toBe(true)
      expect(TERMINAL_ARGUMENTS.run.safeParse({ command: 'ls\npwd' }).success).toBe(true)
      expect(TERMINAL_ARGUMENTS.type.safeParse({ command: 'ls', id: 'box' }).success).toBe(false)
    })

    it('lists them without an id, and how the user hands one over', async () => {
      const list = (answer: unknown) => terminalToolsOverCore(fakeCore({ 'terminals.shared': answer }).withCore, 'conv').call('read', {})
      expect((await list({ terminals: [{ id: ID, title: 'box', cwd: '/h', ssh: 'box' }], others: 2 })).text).toMatch(new RegExp(`- ${ID}：SSH box[^]*另有 2 个终端`))
      expect((await list({ terminals: [], others: 0 })).text).toContain('交给智能体')
    })

    it('only interrupts there', async () => {
      const core = fakeCore({ 'terminals.stop': { ok: true, closed: false, interrupted: true } })
      expect((await terminalToolsOverCore(core.withCore, 'conv').call('stop', { id: ID })).text).toContain('Ctrl+C')
    })
  })

  it('reports a retained tab accurately when connected to an older core', async () => {
    const core = fakeCore({ 'terminals.stop': { ok: true } })
    expect(await terminalToolsOverCore(core.withCore, 'conv').call('stop', { id: ID })).toEqual({ text: '命令已停止；当前后台版本会保留终端标签。' })
  })

  it('does not claim a tab was closed after a refused stop', async () => {
    const core = fakeCore({ 'terminals.stop': new RpcError('not owned', 0, 'terminal-not-found') })
    expect(await terminalToolsOverCore(core.withCore, 'conv').call('stop', { id: ID })).toMatchObject({ isError: true, text: expect.stringContaining('没有这个终端') })
    expect(core.calls).toHaveLength(1)
  })
})
