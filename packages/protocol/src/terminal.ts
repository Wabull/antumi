import { z } from 'zod'
import { antumiToolName } from './chat'

// A terminal in the app's panel: a shell, an agent command, or a user-started CLI installer.
export const Terminal = z.object({
  id: z.string().uuid(),
  sessionId: z.string(),
  cwd: z.string(),
  title: z.string(),
  createdAt: z.number(),
  // A terminal an agent opened to run a command: the conversation it belongs to, the command, and
  // once the command ends, its exit code; it stays until explicitly closed. User-started CLI
  // installers have a command without a conversation. Interactive shells have neither.
  conversationId: z.string().nullable().optional(),
  command: z.string().nullable().optional(),
  exited: z.boolean().optional(),
  exitCode: z.number().int().nullable().optional(),
  // A project's own command Antumi ran in a worktree (ProjectConfig), not the agent's.
  purpose: z.enum(['setup', 'check']).nullable().optional(),
  // The server it is connected to, as the user named it (SshDestination). Not another purpose: a
  // client that does not know a value of that list refuses every terminal with it.
  ssh: z.string().nullable().optional(),
  // The conversation the user handed a terminal of theirs to: its agent may read it and type in it
  // until they take it back (terminals.share).
  sharedWith: z.string().nullable().optional()
})
export type Terminal = z.infer<typeof Terminal>

// Whether a terminal is one the user works in, theirs to hand to an agent: not an agent's own, nor a
// command Antumi runs to its end (an installer, a sign-in).
export function canShareTerminal(terminal: Pick<Terminal, 'conversationId' | 'command' | 'ssh' | 'exited'>): boolean {
  return !terminal.conversationId && !terminal.exited && (terminal.command == null || terminal.ssh != null)
}

// What ssh takes as the server: an alias of ~/.ssh/config, user@host, or ssh://user@host:port. Never an option.
export const SshDestination = z.string().min(1).max(255).regex(/^[^-\s\x00-\x1f\x7f][^\s\x00-\x1f\x7f]*$/)

// A server named in ~/.ssh/config, with what its own entry says of it.
export const SshConfigHost = z.object({
  alias: SshDestination,
  hostName: z.string().optional(),
  user: z.string().optional(),
  port: z.string().optional()
})
export type SshConfigHost = z.infer<typeof SshConfigHost>

export const MAX_TERMINAL_COMMANDS = 200

// A command the user keeps for the terminal panel, so they need not retype or remember it.
export const TerminalCommandFields = z.object({
  // Empty: the command names itself.
  label: z.string().trim().max(80),
  command: z.string().trim().min(1).max(4000),
  // Off, the command lands on the prompt for the user to finish before pressing Enter.
  run: z.boolean(),
  // Offered only in terminals inside this folder or one of its worktrees; null, in every terminal.
  projectPath: z.string().min(1).nullable()
})
export const TerminalCommand = TerminalCommandFields.extend({ id: z.string().uuid(), createdAt: z.number() })
export type TerminalCommand = z.infer<typeof TerminalCommand>

// What an agent's terminal holds, as the agent reads it: the end of its output in plain text, and
// whether the command still runs.
export const TerminalOutput = z.object({
  id: z.string().uuid(),
  command: z.string(),
  output: z.string(),
  // The output was longer than what came back.
  truncated: z.boolean(),
  running: z.boolean(),
  exitCode: z.number().int().nullable(),
  // Only of a terminal the user handed over: where it seems to stand, read from what it shows. At a
  // prompt, something running, waiting for a password or code, or a program that took the whole screen.
  shared: z.object({
    title: z.string(),
    ssh: z.string().nullable(),
    state: z.enum(['prompt', 'running', 'secret', 'screen', 'ended']),
    // The line being written, up to the cursor: which machine a nested ssh is on shows only here.
    line: z.string(),
    // The account and machine a command was typed at, where the prompt named them.
    at: z.string().optional()
  }).optional()
})
export type TerminalOutput = z.infer<typeof TerminalOutput>

// How a run went: started in a terminal, or waiting on the user (Antumi asks where the agent does
// not), or refused by them.
export const TerminalRun = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('started'), terminal: Terminal }),
  z.object({ outcome: z.literal('awaiting') }),
  z.object({ outcome: z.literal('denied') })
])
export type TerminalRun = z.infer<typeof TerminalRun>

// How typing a command in a terminal the user handed over went. Typed, with what came of it; or not
// typed: the user is typing (busy), did something there the agent has not read yet (unseen), or the
// terminal takes no command as it stands (held: a password, a whole-screen program, ended).
export const TerminalTyped = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('typed'), output: TerminalOutput }),
  z.object({ outcome: z.literal('unseen'), output: TerminalOutput }),
  z.object({ outcome: z.literal('held'), output: TerminalOutput }),
  z.object({ outcome: z.literal('busy') }),
  z.object({ outcome: z.literal('awaiting') }),
  z.object({ outcome: z.literal('denied') })
])
export type TerminalTyped = z.infer<typeof TerminalTyped>

// One line, as typing it and pressing Enter takes it: a control character would be a key of its own, and
// one that does not show, or turns the text around, would have the user allow another command than they read.
export const TypedCommand = z.string().trim().min(1).max(4000)
  .regex(/^[^\x00-\x1f\x7f-\x9f]*$/, 'one line, without control characters')
  .regex(/^[^\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\u{e0000}-\u{e0fff}]*$/u, 'without characters that do not show or that turn the text around')

// What a conversation may reach: the terminals handed to it, and how many others are open that the
// user could hand over (never which).
export const SharedTerminals = z.object({
  terminals: z.array(Terminal.pick({ id: true, title: true, cwd: true, ssh: true })),
  others: z.number().int()
})
export type SharedTerminals = z.infer<typeof SharedTerminals>

// The tools that give an agent terminals of its own in the app's panel, and those the user hands it, by
// their MCP names. Typing in the user's is a tool apart: an agent's own rule that lets it start commands
// here must not let it into a server the user is on.
export const TERMINAL_TOOLS = ['run', 'type', 'read', 'stop'] as const
export type TerminalToolKind = (typeof TERMINAL_TOOLS)[number]
export function terminalToolName(kind: TerminalToolKind): string {
  return `terminal_${kind}`
}
// Antumi's own question, as an approval, before it runs an agent's command where the agent asks
// nothing for MCP tools (Codex).
export const TERMINAL_RUN_TOOL = 'antumi_terminal_run'
// Its question before any agent types one in a terminal the user handed over: the agent's own could not
// name the terminal, nor end with it.
export const TERMINAL_TYPE_TOOL = 'antumi_terminal_type'
export function isTerminalRunTool(tool: string): boolean {
  return tool === TERMINAL_RUN_TOOL || tool === TERMINAL_TYPE_TOOL
}

// What a run, or a command typed, says of itself: the command, though a terminal's id was given before it.
// Null for any other call.
export function terminalCommandOf(name: string, input: unknown): string | null {
  const kind = terminalToolKind(name)
  if ((kind !== 'run' && kind !== 'type') || typeof input !== 'object' || input === null) return null
  return 'command' in input && typeof input.command === 'string' ? input.command : null
}

// Which terminal tool a call is, by the name the agent knows it by (mcp__antumi__terminal_run,
// antumi.terminal_run), or null for any other.
export function terminalToolKind(name: string): TerminalToolKind | null {
  const own = antumiToolName(name)
  if (!own?.startsWith('terminal_')) return null
  return TERMINAL_TOOLS.find((kind) => kind === own.slice('terminal_'.length)) ?? null
}
