import { agentBypassMode, canShareTerminal, type AgentKind, type ChatDecision, type ChatPermissionMode, type SharedTerminals as Reachable, type Terminal, type TerminalOutput, type TerminalTyped } from '@antumi/protocol'
import type { DaemonEvent } from '@antumi/protocol/node'
import { TERMINAL_DECISION_WAIT_MS } from './agent-terminals'
import type { SessionHost } from './daemon-client'
import { LateAnswers } from './late-answers'
import { Rejection } from './rejection'
import { keystrokes, mayMove, placeOf, readableOutput, sameSpot, saysGoodbye, screenOf, steady, unfinished, type Screen } from './terminal-screen'
import type { TerminalService } from './terminal-service'

const DEFAULT_TAIL = 8000
// Beside a command that was not typed: enough to see why, short of the whole terminal again.
const HELD_TAIL = 2000
// Of the line a terminal stands at, on the user's card.
const SHOWN_LINE = 160
// As much as the daemon keeps of a terminal.
const KEPT_CHARS = 512 * 1024
const CTRL_C = '\x03'

const TIMES = {
  // A key pressed this lately is someone typing; how long a command waits for them to be done.
  typingMs: 2000,
  busyMs: 15_000,
  // How long it must be quiet before the line is taken for the prompt it was, for one that only looks
  // like a prompt, and before something is said to go on without a word.
  promptMs: 300,
  likelyMs: 800,
  quietMs: 3000,
  // At most, whatever it prints: an agent's own timeout is not far behind.
  typedMs: 20_000,
  decisionMs: TERMINAL_DECISION_WAIT_MS
}

// What the user has under their fingers in a terminal, handed over or not. Lost with core, which then
// takes the agent to have seen nothing.
type Typing = { at: number; pending: string }
// What the agent a terminal is handed to knows of it. handed: which hand-over, so that a yes given in an
// earlier one does not count. prompt: the line as last seen with the shell waiting. own: what runs is the
// agent's. line, end: the line it was last shown, and how far the output had come. moves: how often the
// shell may have become another machine's, for prompts that do not say which they are on.
type Known = { handed: number; seen: boolean; told: TerminalOutputState | null; prompt: string | null; own: boolean; typing: boolean; line: string; end: number; moves: number }
type TerminalOutputState = NonNullable<TerminalOutput['shared']>['state']

// A terminal's output as it comes, from what the daemon kept of it on.
class Printed {
  raw = ''
  end = 0
  cut = false
  exited = false
  private started = false
  private readonly early: Extract<DaemonEvent, { event: 'data' }>[] = []
  private changed = () => {}

  constructor(private readonly daemon: SessionHost, private readonly sessionId: string) {}

  async follow<T>(work: () => Promise<T>): Promise<T> {
    const stop = this.daemon.onEvent((event) => {
      if (event.sessionId !== this.sessionId) return
      if (event.event === 'exit') this.exited = true
      else if (event.event !== 'data') return
      else if (this.started) this.take(event)
      else this.early.push(event)
      this.changed()
    })
    try {
      const kept = await this.daemon.request('attach', { sessionId: this.sessionId }).catch(() => null)
      if (!kept) this.exited = true
      else {
        this.raw = kept.buffer
        this.end = kept.endOffset
        this.cut = kept.bufferStart > 0
        this.exited ||= kept.exited
      }
      this.started = true
      for (const event of this.early) this.take(event)
      return await work()
    } finally {
      stop()
    }
  }

  private take({ data, offset }: { data: string; offset: number }): void {
    const fresh = data.slice(Math.max(0, this.end - offset))
    if (!fresh) return
    this.raw += fresh
    this.end += fresh.length
    if (this.raw.length > KEPT_CHARS * 2) {
      this.raw = this.raw.slice(-KEPT_CHARS)
      this.cut = true
    }
  }

  since(offset: number): string {
    return this.raw.slice(Math.max(0, this.raw.length - (this.end - offset)))
  }

  // What comes first: output, a silence of that length, or the end of the time (or of the terminal).
  next(ms: number, until: number): Promise<'printed' | 'quiet' | 'over'> {
    const left = until - Date.now()
    if (this.exited || left <= 0) return Promise.resolve('over')
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(ms < left ? 'quiet' : 'over'), Math.min(ms, left))
      this.changed = () => {
        clearTimeout(timer)
        resolve(this.exited ? 'over' : 'printed')
      }
    })
  }
}

// Modes in which nothing is changed, a server no more than a file.
const READS_ONLY: readonly ChatPermissionMode[] = ['plan', 'readOnly', 'read-only']

// Terminals of the user's that they handed to a conversation's agent: it reads what is there and types
// commands after them, in the shell, server or program they are in. Every rule of it is here. Antumi asks
// before each command, whatever the agent, until the user lets it type in this terminal: a yes of the
// agent's own would reach past the one terminal, and past its hand-over. A conversation allowed
// everything is not asked about, and one that plans types nothing.
export class SharedTerminals {
  private readonly typing = new Map<string, Typing>()
  private readonly known = new Map<string, Known>()
  private readonly answers: LateAnswers
  // Allowed once, but not typed: the terminal had changed by the time the user said yes.
  private readonly unspent = new Set<string>()
  private readonly times: typeof TIMES
  private handed = 0
  private asks = 0
  private forgetting = false

  constructor(
    private readonly terminals: Pick<TerminalService, 'list' | 'share'>,
    private readonly daemon: SessionHost,
    private readonly caller: (conversationId: string) => { agent: AgentKind; mode: ChatPermissionMode | null },
    // at: the terminal and the line it stands at. answers: a program there gets it, not a shell.
    private readonly ask: (conversationId: string, command: string, at: string, answers: boolean) => Promise<ChatDecision>,
    times: Partial<typeof TIMES> = {}
  ) {
    this.times = { ...TIMES, ...times }
    this.answers = new LateAnswers(this.times.decisionMs)
  }

  // From the first terminal anything is kept of.
  private forgetEnded(): void {
    if (this.forgetting) return
    this.forgetting = true
    this.daemon.onEvent((event) => {
      if (event.event !== 'exit') return
      this.typing.delete(event.sessionId)
      this.known.delete(event.sessionId)
    })
  }

  share(id: string, conversationId: string | null): void {
    const terminal = this.terminals.list().find((each) => each.id === id)
    if (!terminal) throw new Rejection('terminal-not-found', '没有这个终端')
    if (conversationId && !canShareTerminal(terminal)) throw new Rejection('terminal-not-shareable', '这个终端不能交给智能体')
    this.known.delete(terminal.sessionId)
    this.terminals.share(id, conversationId)
  }

  reachable(conversationId: string): Reachable {
    const open = this.terminals.list().filter(canShareTerminal)
    const terminals = open.filter((terminal) => terminal.sharedWith === conversationId).map(({ id, title, cwd, ssh }) => ({ id, title, cwd, ssh }))
    return { terminals, others: open.length - terminals.length }
  }

  has(conversationId: string, id: string): boolean {
    return this.terminals.list().some((each) => each.id === id && each.sharedWith === conversationId)
  }

  // Keys sent to a terminal from a client, which is the user.
  typed(sessionId: string, data: string): void {
    const keys = keystrokes(data)
    if (!keys) return
    this.forgetEnded()
    this.typing.set(sessionId, { at: Date.now(), pending: unfinished(this.typing.get(sessionId)?.pending ?? '', keys) })
    const known = this.known.get(sessionId)
    if (!known) return
    known.seen = false
    // Entering the password a command of the agent's asked for leaves the command its own.
    if (/[\r\n]/.test(keys) && known.told !== 'secret') {
      known.own = false
      known.moves++
    }
  }

  async read(conversationId: string, id: string, tail?: number, wait = 0): Promise<TerminalOutput> {
    const terminal = this.require(conversationId, id)
    const printed = new Printed(this.daemon, terminal.sessionId)
    return printed.follow(async () => {
      const known = this.knownOf(terminal)
      let screen = screenOf(printed.raw, known.prompt)
      if (wait > 0 && screen.state === 'running') screen = await this.settled(printed, Date.now() + wait * 1000, Infinity, () => screenOf(printed.raw, known.prompt))
      // Taken back while it waited: what came since is not the agent's to see.
      this.require(conversationId, id)
      return this.told(terminal, printed, screen, printed.raw, tail)
    })
  }

  async type(conversationId: string, id: string, command: string): Promise<TerminalTyped> {
    const terminal = this.require(conversationId, id)
    const { agent, mode } = this.caller(conversationId)
    if (mode && READS_ONLY.includes(mode)) throw new Rejection('terminal-read-only-mode', '没有敲：规划或只读模式下只能读用户的终端，不能往里敲命令。')
    const known = this.knownOf(terminal)
    // Two at once would have the second land in the first one's program.
    if (known.typing) return { outcome: 'busy' }
    known.typing = true
    try {
      const printed = new Printed(this.daemon, terminal.sessionId)
      return await printed.follow(async () => {
        const before = await this.look(conversationId, terminal, printed)
        if ('outcome' in before) return before
        // A yes is for where the terminal stood: another machine, or another question, is asked about anew.
        const answers = before.state === 'running'
        const spot = answers ? ['answers', before.line] : placeOf(before.line) ?? [known.moves, steady(before.line)]
        const once = JSON.stringify([id, known.handed, spot, command])
        if (mode !== agentBypassMode(agent) && !this.unspent.has(once)) {
          const ask = () => this.ask(conversationId, command, this.standing(terminal, before.line), answers)
          const answer = answers
            // What a program asks is answered one at a time, whatever the terminal is allowed.
            ? await this.answers.settle(`${once}#${++this.asks}`, once, () => ask().then((decision) => decision === 'deny' ? decision : 'allow'))
            : await this.answers.settle(JSON.stringify([conversationId, id, known.handed, spot]), once, ask)
          if (answer !== 'allowed') return { outcome: answer }
          this.unspent.add(once)
          // The user may have gone on in it, or taken it back, before they answered.
          const after = await this.look(conversationId, terminal, printed)
          if ('outcome' in after) return after
        }
        this.unspent.delete(once)
        return { outcome: 'typed', output: await this.enter(conversationId, terminal, known, printed, command) }
      })
    } finally {
      known.typing = false
    }
  }

  // The terminal by its name and the line it stands at, which alone says the machine after a nested ssh.
  private standing(terminal: Terminal, line: string): string {
    const shown = line.trim()
    return `${terminal.ssh ?? terminal.title}${shown ? ` · ${shown.length > SHOWN_LINE ? `…${shown.slice(-SHOWN_LINE)}` : shown}` : ''}`
  }

  // Ctrl+C, for a command the agent typed itself: what the user runs there is theirs to stop.
  async interrupt(conversationId: string, id: string): Promise<void> {
    const terminal = this.require(conversationId, id)
    const known = this.knownOf(terminal)
    if (!known.own) throw new Rejection('terminal-not-own-command', '没有停止：这个终端里没有你敲下、还在运行的命令。用户自己运行的程序由用户来停。')
    if (this.beingTypedIn(terminal.sessionId, null)) throw new Rejection('terminal-busy', '没有停止：用户正在这个终端里输入，稍后再试。')
    await this.daemon.request('write', { sessionId: terminal.sessionId, data: CTRL_C })
  }

  private require(conversationId: string, id: string): Terminal {
    const terminal = this.terminals.list().find((each) => each.id === id && each.sharedWith === conversationId)
    if (!terminal) throw new Rejection('terminal-not-found', 'no such terminal of this conversation')
    return terminal
  }

  private knownOf({ sessionId }: Terminal): Known {
    this.forgetEnded()
    const known = this.known.get(sessionId) ?? { handed: ++this.handed, seen: false, told: null, prompt: null, own: false, typing: false, line: '', end: 0, moves: 0 }
    this.known.set(sessionId, known)
    return known
  }

  // line: what the terminal shows, null where nobody looked. At the bare prompt there is nothing unfinished,
  // whatever was typed and taken away again.
  private beingTypedIn(sessionId: string, screen: Screen | null): boolean {
    const typing = this.typing.get(sessionId)
    if (!typing) return false
    if (Date.now() - typing.at < this.times.typingMs) return true
    // A key a program took (q in a pager) is not on the line; a prompt ending as what was typed does may be it.
    if (screen?.state === 'prompt' && (screen.certain || screen.line.trimEnd().at(-1) !== typing.pending.trimEnd().at(-1))) typing.pending = ''
    return typing.pending !== ''
  }

  // Where a command can be typed right now, or why it cannot. Nothing is waited for after the last look, so
  // what holds here holds for the keys sent next.
  private async look(conversationId: string, terminal: Terminal, printed: Printed): Promise<Screen | TerminalTyped> {
    const until = Date.now() + this.times.busyMs
    const known = this.knownOf(terminal)
    while (this.beingTypedIn(terminal.sessionId, screenOf(printed.raw, known.prompt))) {
      if (Date.now() >= until) return { outcome: 'busy' }
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, this.times.typingMs)))
    }
    this.require(conversationId, terminal.id)
    const screen = screenOf(printed.raw, known.prompt)
    const unseen = !known.seen || this.changed(known, printed, screen)
    // Only a program the agent started takes its input: what else runs is the user's, or is half a line of theirs.
    const open = screen.state === 'prompt' || (screen.state === 'running' && known.own)
    if (!unseen && !printed.exited && open) return screen
    return { outcome: unseen ? 'unseen' : 'held', output: this.told(terminal, printed, screen, printed.raw, HELD_TAIL) }
  }

  // Whether it stands elsewhere than the agent was last shown, with nobody having typed: a connection that
  // ended, a program that did, or its next question.
  private changed(known: Known, printed: Printed, screen: Screen): boolean {
    if (screen.state !== known.told) return true
    if (screen.state === 'running') return screen.line !== known.line
    if (screen.state !== 'prompt') return false
    const left = saysGoodbye(readableOutput(printed.since(known.end), HELD_TAIL).text)
    if (left) known.moves++
    return left || !sameSpot(screen.line, known.line)
  }

  private async enter(conversationId: string, terminal: Terminal, known: Known, printed: Printed, command: string): Promise<TerminalOutput> {
    const from = printed.end
    const before = screenOf(printed.raw, known.prompt)
    if (before.state === 'prompt') known.prompt = before.line
    known.own = true
    if (mayMove(command)) known.moves++
    await this.daemon.request('write', { sessionId: terminal.sessionId, data: `${command}\r` })
    const screen = await this.settled(printed, Date.now() + this.times.typedMs, this.times.quietMs, () => this.entered(printed, from, known.prompt))
    if (!this.has(conversationId, terminal.id)) throw new Rejection('terminal-taken-back', '命令已经敲进去了，但用户随后收回了这个终端，结果你看不到了。')
    return this.told(terminal, printed, screen, printed.since(from), undefined, { command, at: before.state === 'prompt' ? placeOf(before.line) : null })
  }

  // Waits until the terminal stands still: at a prompt, sooner at the very one it came from; waiting for
  // a secret; or silent for so long that what runs may have nothing to say.
  private async settled(printed: Printed, until: number, quietMs: number, look: () => Screen): Promise<Screen> {
    const { promptMs, likelyMs } = this.times
    let quiet = 0
    for (;;) {
      const reach = quiet < promptMs ? promptMs : quiet < likelyMs ? likelyMs : quietMs
      const came = await printed.next(Number.isFinite(reach) ? reach - quiet : until - Date.now(), until)
      if (came === 'printed') {
        quiet = 0
        continue
      }
      const screen = look()
      if (came === 'over' || reach === quietMs) return screen
      if (screen.state !== 'running' && (screen.state !== 'prompt' || screen.certain || reach === likelyMs)) return screen
      quiet = reach
    }
  }

  // Until the command's own line has ended, what stands there is that line, not a prompt.
  private entered(printed: Printed, from: number, prompt: string | null): Screen {
    const screen = screenOf(printed.raw, prompt)
    return screen.state === 'prompt' && !/[\n\x1b]/.test(printed.since(from)) ? { ...screen, state: 'running' } : screen
  }

  // What the agent is given, which it has then seen.
  private told(terminal: Terminal, printed: Printed, screen: Screen, raw: string, tail = DEFAULT_TAIL, typed?: { command: string; at: string | null }): TerminalOutput {
    const known = this.knownOf(terminal)
    const state = printed.exited ? 'ended' : screen.state
    const { text, truncated } = readableOutput(raw, tail)
    known.seen = true
    known.told = state
    known.line = screen.line
    known.end = printed.end
    if (state === 'prompt') {
      known.prompt = screen.line
      known.own = false
    }
    return {
      id: terminal.id,
      command: typed?.command ?? terminal.title,
      output: text,
      truncated: truncated || (raw === printed.raw && printed.cut),
      running: !printed.exited,
      exitCode: null,
      shared: { title: terminal.title, ssh: terminal.ssh ?? null, state, line: screen.line, ...(typed?.at ? { at: typed.at } : {}) }
    }
  }
}
