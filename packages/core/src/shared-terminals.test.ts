import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentKind, ChatDecision, ChatPermissionMode, Terminal } from '@antumi/protocol'
import { agentBypassMode } from '@antumi/protocol'
import { daemonSchemas, type DaemonEvent } from '@antumi/protocol/node'
import type { SessionHost } from './daemon-client'
import { SharedTerminals } from './shared-terminals'
import { TaskStore } from './task-store'
import { TerminalService } from './terminal-service'

const CHAT = '00000000-0000-4000-8000-00000000000a'
const OTHER = '00000000-0000-4000-8000-00000000000b'
const TIMES = { typingMs: 30, busyMs: 120, promptMs: 10, likelyMs: 25, quietMs: 60, typedMs: 400, decisionMs: 60 }

// A daemon whose shells print what the test has them print.
function fakeDaemon() {
  const listeners = new Set<(event: DaemonEvent) => void>()
  const outputs = new Map<string, string>()
  const written: string[] = []
  let started = 0
  const host = {
    written,
    // What the shell prints once these keys arrive, echo and all.
    reply: (_keys: string, _print: (data: string) => void): void => {},
    print(sessionId: string, data: string) {
      const before = outputs.get(sessionId) ?? ''
      outputs.set(sessionId, before + data)
      for (const listener of [...listeners]) listener({ event: 'data', sessionId, data, offset: before.length })
    },
    exit(sessionId: string) {
      for (const listener of [...listeners]) listener({ event: 'exit', sessionId, exitCode: 0 })
    },
    get listening() { return listeners.size }
  }
  const answer = (method: string, params: { sessionId: string; data: string }): unknown => {
    const { sessionId } = params
    if (method === 'spawn') return { sessionId: `session-${++started}` }
    if (method === 'info') return { version: '0', pid: 1, features: ['unset-env'] }
    if (method === 'attach') {
      const buffer = outputs.get(sessionId) ?? ''
      return { sessionId, buffer, bufferStart: 0, endOffset: buffer.length, exited: false, exitCode: null }
    }
    if (method === 'write') {
      written.push(params.data)
      host.reply(params.data, (data) => host.print(sessionId, data))
    }
    return { ok: true }
  }
  const daemon: SessionHost = {
    request: async (method, params) => daemonSchemas[method].result.parse(answer(method, { sessionId: '', data: '', ...params })),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  return Object.assign(host, { daemon })
}

describe('SharedTerminals', () => {
  let root: string
  let tasks: TaskStore
  let host: ReturnType<typeof fakeDaemon>
  let terminals: TerminalService
  let shell: Terminal
  let caller: { agent: AgentKind; mode: ChatPermissionMode | null }
  let asked: string[]
  let decide: () => Promise<ChatDecision>
  let shared: SharedTerminals
  const create = () => new SharedTerminals(terminals, host.daemon, () => caller, (_id, command, at, answers) => {
    asked.push(`${at} ${command}${answers ? ' (answer)' : ''}`)
    return decide()
  }, TIMES)
  const echo = (output: string, prompt = 'box$ ') => { host.reply = (keys, print) => print(`${keys.replace('\r', '\r\n')}${output}${prompt}`) }

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-shared-'))
    const database = path.join(root, 'antumi.db')
    tasks = new TaskStore(database)
    host = fakeDaemon()
    terminals = new TerminalService(database, host.daemon, () => {}, Date.now, null, async () => ({ command: 'ssh', args: ['--', 'box'], env: {} }))
    caller = { agent: 'claude', mode: 'bypass' }
    asked = []
    decide = async () => 'allow'
    shared = create()
    shell = await terminals.openSsh('box')
    host.print(shell.sessionId, 'Welcome\r\nbox$ ')
    shared.share(shell.id, CHAT)
  })

  afterEach(() => {
    terminals.close()
    tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  // Typing takes the agent having read the terminal.
  const typeSeen = async (command: string) => {
    await shared.read(CHAT, shell.id)
    return shared.type(CHAT, shell.id, command)
  }

  it('reaches only what was handed to it, and learns only how many others there are', async () => {
    const local = await terminals.open(root)
    expect(shared.reachable(CHAT)).toEqual({ terminals: [{ id: shell.id, title: 'box', cwd: shell.cwd, ssh: 'box' }], others: 1 })
    expect(shared.reachable(OTHER)).toEqual({ terminals: [], others: 2 })
    await expect(shared.read(CHAT, local.id)).rejects.toMatchObject({ reason: 'terminal-not-found' })
    await expect(shared.type(OTHER, shell.id, 'ls')).rejects.toMatchObject({ reason: 'terminal-not-found' })
    expect(host.written).toEqual([])
  })

  it('has one conversation at a time, and none once taken back or the conversation is gone', async () => {
    shared.share(shell.id, OTHER)
    await expect(shared.read(CHAT, shell.id)).rejects.toMatchObject({ reason: 'terminal-not-found' })
    expect((await shared.read(OTHER, shell.id)).output).toContain('Welcome')
    shared.share(shell.id, null)
    await expect(shared.read(OTHER, shell.id)).rejects.toMatchObject({ reason: 'terminal-not-found' })
    shared.share(shell.id, CHAT)
    terminals.takeBack(CHAT)
    expect(terminals.list()[0]?.sharedWith).toBeNull()
  })

  it('cannot hand over an agent\'s own terminal', async () => {
    const own = await terminals.run(CHAT, root, 'pnpm dev')
    expect(() => shared.share(own.id, OTHER)).toThrow('不能交给')
  })

  it('shows what is there before the first command, then types it and gives back what it printed', async () => {
    echo('a  b\r\n')
    expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'unseen', output: { output: expect.stringContaining('Welcome'), shared: { state: 'prompt', ssh: 'box' } } })
    expect(host.written).toEqual([])
    const typed = await shared.type(CHAT, shell.id, 'ls')
    expect(typed).toMatchObject({ outcome: 'typed', output: { command: 'ls', output: 'ls\na  b\nbox$', shared: { state: 'prompt', line: 'box$ ' } } })
    expect(host.written).toEqual(['ls\r'])
  })

  it('does not type after the user did something the agent has not read', async () => {
    echo('')
    await shared.read(CHAT, shell.id)
    shared.typed(shell.sessionId, 'cd /\r')
    host.print(shell.sessionId, 'cd /\r\nbox:/$ ')
    expect(await shared.type(CHAT, shell.id, 'rm -rf build')).toMatchObject({ outcome: 'unseen', output: { output: expect.stringContaining('box:/$') } })
    expect(host.written).toEqual([])
    expect(await shared.type(CHAT, shell.id, 'rm -rf build')).toMatchObject({ outcome: 'typed' })
  })

  it('waits for a line the user is typing, and gives up on one they leave', async () => {
    await shared.read(CHAT, shell.id)
    shared.typed(shell.sessionId, 'git st')
    host.print(shell.sessionId, 'git st')
    expect(await shared.type(CHAT, shell.id, 'ls')).toEqual({ outcome: 'busy' })
    // Taken away again: back at the bare prompt, however it was erased.
    host.print(shell.sessionId, '\x1b[6D\x1b[K')
    expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'unseen' })
    // What the terminal answers by itself is nobody typing.
    shared.typed(shell.sessionId, '\x1b[1;5R')
    echo('')
    expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'typed' })
  })

  it('shows where it stands first when the connection ended by itself', async () => {
    host.print(shell.sessionId, '\r\nroot@prod:~# ')
    await shared.read(CHAT, shell.id)
    host.print(shell.sessionId, '\r\nConnection to prod closed by remote host.\r\ndev@box:~$ ')
    expect(await shared.type(CHAT, shell.id, 'rm -rf build')).toMatchObject({ outcome: 'unseen', output: { shared: { line: 'dev@box:~$ ' } } })
    // The prompts may well look the same.
    host.print(shell.sessionId, '\r\n❯ ')
    await shared.read(CHAT, shell.id)
    host.print(shell.sessionId, '\r\nConnection to prod closed.\r\n❯ ')
    expect(await shared.type(CHAT, shell.id, 'rm -rf build')).toMatchObject({ outcome: 'unseen' })
    expect(host.written).toEqual([])
  })

  it('gives a program only what the agent\'s own asked, once it was read', async () => {
    host.print(shell.sessionId, 'drop\r\nDrop it? [y/N] ')
    expect(await typeSeen('y')).toMatchObject({ outcome: 'held', output: { shared: { state: 'running' } } })
    host.print(shell.sessionId, '\r\nbox$ ')
    host.reply = (_keys, print) => print('drop\r\nDrop 5 tables? [y/N] ')
    await typeSeen('drop')
    host.print(shell.sessionId, '\r\nDrop 500 tables? [y/N] ')
    expect(await shared.type(CHAT, shell.id, 'y')).toMatchObject({ outcome: 'unseen' })
    // It ended meanwhile: the answer would be a command.
    host.print(shell.sessionId, '\r\nbox$ ')
    expect(await shared.type(CHAT, shell.id, 'y')).toMatchObject({ outcome: 'unseen' })
    expect(host.written).toEqual(['drop\r'])
  })

  it('does not go on with a line the user left before core started again', async () => {
    host.print(shell.sessionId, 'rm -rf imp')
    shared = create()
    expect(await typeSeen('ls')).toMatchObject({ outcome: 'held' })
    expect(host.written).toEqual([])
  })

  it('does not take a key a pager swallowed for a line left unfinished', async () => {
    shared.typed(shell.sessionId, 'q')
    await new Promise((resolve) => setTimeout(resolve, TIMES.typingMs))
    expect(await typeSeen('ls')).toMatchObject({ outcome: 'typed' })
  })

  it('never types at a password or in a whole-screen program', async () => {
    host.print(shell.sessionId, 'sudo ls\r\n[sudo] password for dev: ')
    expect(await typeSeen('hunter2')).toMatchObject({ outcome: 'held', output: { shared: { state: 'secret' } } })
    host.print(shell.sessionId, '\r\nbox$ vim\r\n\x1b[?1049h~')
    expect(await typeSeen('ls')).toMatchObject({ outcome: 'held', output: { shared: { state: 'screen' } } })
    expect(host.written).toEqual([])
  })

  it('returns at once when a command asks for a password, and says what may still run', async () => {
    host.reply = (_keys, print) => print('sudo ls\r\n[sudo] password for dev: ')
    expect(await typeSeen('sudo ls')).toMatchObject({ outcome: 'typed', output: { shared: { state: 'secret' } } })
    host.print(shell.sessionId, '\r\nbox$ ')
    host.reply = (_keys, print) => print('sleep 9\r\n')
    expect(await typeSeen('sleep 9')).toMatchObject({ outcome: 'typed', output: { shared: { state: 'running' } } })
  })

  it('waits for a running command when reading', async () => {
    host.print(shell.sessionId, 'make\r\n')
    setTimeout(() => host.print(shell.sessionId, 'built\r\nbox$ '), 80)
    expect(await shared.read(CHAT, shell.id, undefined, 2)).toMatchObject({ output: expect.stringContaining('built'), shared: { state: 'prompt' } })
    expect(host.listening).toBeLessThanOrEqual(1)
  })

  it('stops only a command it typed itself, and leaves the terminal open', async () => {
    host.print(shell.sessionId, 'pnpm dev\r\n')
    await shared.read(CHAT, shell.id)
    await expect(shared.interrupt(CHAT, shell.id)).rejects.toMatchObject({ reason: 'terminal-not-own-command' })
    host.print(shell.sessionId, '^C\r\nbox$ ')
    host.reply = (_keys, print) => print('sudo make\r\nPassword: ')
    await typeSeen('sudo make')
    // The password the user enters is the agent's command going on.
    shared.typed(shell.sessionId, 'secret\r')
    host.print(shell.sessionId, '\r\nworking\r\n')
    await new Promise((resolve) => setTimeout(resolve, TIMES.typingMs))
    await shared.interrupt(CHAT, shell.id)
    expect(host.written.at(-1)).toBe('\x03')
    expect(terminals.list()).toHaveLength(1)
  })

  it.each(['plan', 'readOnly', 'read-only'] as const)('types nothing for a conversation in %s mode, which may still read', async (mode) => {
    caller = { agent: 'claude', mode }
    expect(await shared.read(CHAT, shell.id)).toMatchObject({ shared: { state: 'prompt' } })
    await expect(shared.type(CHAT, shell.id, 'ls')).rejects.toMatchObject({ reason: 'terminal-read-only-mode' })
    expect(host.written).toEqual([])
  })

  it('asks nothing for one allowed everything, by the agent\'s own name for that mode', async () => {
    echo('')
    for (const agent of ['claude', 'codex'] as const) {
      caller = { agent, mode: agentBypassMode(agent) }
      expect(await typeSeen('ls')).toMatchObject({ outcome: 'typed' })
    }
    expect(asked).toEqual([])
  })

  describe.each(['claude', 'codex'] as const)('before %s types, short of full access', (agent) => {
    beforeEach(() => {
      caller = { agent, mode: 'ask' }
      echo('')
    })

    it('asks for each command, naming the server, until the user allows this terminal', async () => {
      expect(await typeSeen('ls')).toMatchObject({ outcome: 'typed' })
      decide = async () => 'allowForSession'
      await shared.type(CHAT, shell.id, 'pwd')
      await shared.type(CHAT, shell.id, 'id')
      expect(asked).toEqual(['box · box$ ls', 'box · box$ pwd'])
      const other = await terminals.openSsh('db')
      host.print(other.sessionId, 'db$ ')
      shared.share(other.id, CHAT)
      await shared.read(CHAT, other.id)
      await shared.type(CHAT, other.id, 'id')
      // Handed over anew, it is asked about anew.
      shared.share(shell.id, null)
      shared.share(shell.id, CHAT)
      await typeSeen('id')
      expect(asked.slice(2)).toEqual(['db · db$ id', 'box · box$ id'])
    })

    it('types nothing on a no, and nothing while the answer is out', async () => {
      decide = async () => 'deny'
      expect(await typeSeen('ls')).toEqual({ outcome: 'denied' })
      let answer: (decision: ChatDecision) => void = () => {}
      decide = () => new Promise((resolve) => { answer = resolve })
      expect(await shared.type(CHAT, shell.id, 'ls')).toEqual({ outcome: 'awaiting' })
      expect(host.written).toEqual([])
      answer('allow')
      expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'typed' })
    })

    it('looks again once the user said yes, and keeps that yes', async () => {
      host.print(shell.sessionId, '\r\ndev@box:~$ ')
      await shared.read(CHAT, shell.id)
      const go = (to: string) => async (): Promise<ChatDecision> => {
        shared.typed(shell.sessionId, 'on\r')
        host.print(shell.sessionId, `on\r\n${to}`)
        return 'allow'
      }
      decide = go('dev@box:/$ ')
      expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'unseen' })
      expect(host.written).toEqual([])
      expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'typed' })
      expect(asked).toHaveLength(1)
      // But not where the terminal has become another machine's.
      await shared.read(CHAT, shell.id)
      host.print(shell.sessionId, '\r\ndev@box:~$ ')
      await shared.read(CHAT, shell.id)
      decide = go('root@prod:~# ')
      expect(await shared.type(CHAT, shell.id, 'reboot')).toMatchObject({ outcome: 'unseen' })
      decide = async () => 'deny'
      expect(await shared.type(CHAT, shell.id, 'reboot')).toEqual({ outcome: 'denied' })
      expect(asked.slice(1)).toEqual(['box · dev@box:~$ reboot', 'box · root@prod:~# reboot'])
      expect(host.written).toEqual(['ls\r'])
    })

    it('holds a yes for the terminal to the machine it was given on', async () => {
      const at = async (prompt: string, command: string) => {
        shared.typed(shell.sessionId, 'x\r')
        host.print(shell.sessionId, `x\r\n${prompt}`)
        echo('', prompt)
        asked = []
        expect(await typeSeen(command)).toMatchObject({ outcome: 'typed' })
        return asked.length
      }
      decide = async () => 'allowForSession'
      expect(await at('dev@box:~$ ', 'ls')).toBe(1)
      expect(await at('dev@box:/srv$ ', 'ls')).toBe(0)
      expect(await at('root@prod:~# ', 'reboot')).toBe(1)
      expect(await at('dev@box:~$ ', 'id')).toBe(0)
      // A prompt that does not say where it is: anything the user ran may have moved it.
      expect(await at('❯ ', 'ls')).toBe(1)
      asked = []
      await shared.type(CHAT, shell.id, 'pwd')
      expect(asked).toEqual([])
      expect(await at('❯ ', 'ls')).toBe(1)
      asked = []
      await shared.type(CHAT, shell.id, 'ssh prod')
      await shared.type(CHAT, shell.id, 'reboot')
      expect(asked).toEqual(['box · ❯ reboot'])
    })

    it('asks about each answer to a program, whatever the terminal is allowed', async () => {
      decide = async () => 'allowForSession'
      host.reply = (_keys, print) => print('drop\r\nDrop it? [y/N] ')
      await typeSeen('drop')
      host.reply = (_keys, print) => print('y\r\nReally? [y/N] ')
      await shared.type(CHAT, shell.id, 'y')
      echo('')
      await shared.type(CHAT, shell.id, 'y')
      expect(asked).toEqual(['box · box$ drop', 'box · Drop it? [y/N] y (answer)', 'box · Really? [y/N] y (answer)'])
      await shared.type(CHAT, shell.id, 'ls')
      expect(asked).toHaveLength(3)
    })

    it('types nothing in a terminal taken back while the user was asked', async () => {
      await shared.read(CHAT, shell.id)
      decide = async () => {
        shared.share(shell.id, null)
        return 'allow'
      }
      await expect(shared.type(CHAT, shell.id, 'ls')).rejects.toMatchObject({ reason: 'terminal-not-found' })
      expect(host.written).toEqual([])
    })
  })

  it('stays handed over when core starts again, the agent reading it afresh', async () => {
    await shared.read(CHAT, shell.id)
    shared = create()
    expect(await shared.type(CHAT, shell.id, 'ls')).toMatchObject({ outcome: 'unseen' })
  })

  it('tells the agent its command went in when the terminal was taken back meanwhile', async () => {
    await shared.read(CHAT, shell.id)
    host.reply = (_keys, print) => {
      print('cat key\r\n')
      shared.share(shell.id, null)
      print('SECRET\r\nbox$ ')
    }
    await expect(shared.type(CHAT, shell.id, 'cat key')).rejects.toMatchObject({ reason: 'terminal-taken-back' })
  })
})
