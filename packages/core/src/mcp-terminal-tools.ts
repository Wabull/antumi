import { z } from 'zod'
import { RpcError, TypedCommand, terminalToolName, type RpcConnection, type SharedTerminals, type TerminalOutput, type TerminalToolKind } from '@antumi/protocol'
import type { ToolOutcome } from './mcp-browser-tools'

export type TerminalTools = {
  call(kind: TerminalToolKind, args: Record<string, unknown>): Promise<ToolOutcome>
}

const Id = z.string().uuid()

// Checked before anything is asked of core, so a mistake comes back as text the model can act on.
export const TERMINAL_ARGUMENTS: Record<TerminalToolKind, z.ZodType<Record<string, unknown>>> = {
  run: z.object({ command: z.string().trim().min(1).max(4000), cwd: z.string().trim().optional() }),
  type: z.object({ id: Id, command: TypedCommand }),
  read: z.object({ id: Id.optional(), tail: z.number().int().min(200).max(50_000).optional(), wait: z.number().int().min(1).max(20).optional() }),
  stop: z.object({ id: Id })
}

const acts = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const

export const TERMINAL_TOOL_SPECS = [
  {
    kind: 'run' as const,
    name: terminalToolName('run'),
    title: '在用户能看到的终端里运行',
    description:
      '在 Antumi 的终端面板里为这条会话新开一个标签，用用户的登录 shell 运行一条命令；用户能实时看到输出，也能停掉它。' +
      '用来跑要一直运行、用户也想看的进程：开发服务器、watch、测试的 watch 模式、日志 tail。' +
      '一次性的命令（构建、测试、git、查看文件）继续用你自己的 shell 工具，不要用这个。' +
      '返回标签 id 和刚启动时的输出；之后用 terminal_read 读，用 terminal_stop 停止并关闭标签。' +
      '可能要用户先在对话里确认：返回「等待用户确认」时先停下，等用户同意后再用同样的命令调用一次。',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要运行的命令，原样交给 shell' },
        cwd: { type: 'string', description: '工作目录的绝对路径，可选；不给就用这条会话的项目目录' }
      },
      required: ['command'],
      additionalProperties: false
    },
    annotations: acts
  },
  {
    kind: 'type' as const,
    name: terminalToolName('type'),
    title: '在用户交给你的终端里敲命令',
    description:
      '把一行命令敲进用户交给你的终端并回车，在它当前所在的 shell 或 ssh 到的服务器里执行，返回屏幕上的结果。id 用 terminal_read（不带 id）列出。' +
      '用户也在用这个终端：返回「没有敲」时按说明处理。密码和验证码不要代填。可能要用户先确认：返回「等待用户确认」时先停下。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '用户交给你的终端 id' },
        command: { type: 'string', description: '一行命令' }
      },
      required: ['id', 'command'],
      additionalProperties: false
    },
    annotations: acts
  },
  {
    kind: 'read' as const,
    name: terminalToolName('read'),
    title: '读终端的输出',
    description: '读 terminal_run 开的某个终端最近的输出（纯文本，去掉了颜色），以及命令是否还在运行、退出码。不给 id 时列出用户交给你的终端。只能读这条会话自己开的和用户交给你的。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '终端的标签 id；不给就列出用户交给你的' },
        wait: { type: 'number', description: '只用于用户交给你的终端：最多等多少秒（1–20），命令一结束就返回' },
        tail: { type: 'number', description: '最多返回最后多少个字符，默认 8000' }
      },
      additionalProperties: false
    },
    annotations: readOnly
  },
  {
    kind: 'stop' as const,
    name: terminalToolName('stop'),
    title: '停止并关闭终端',
    description: '停止 terminal_run 开的命令，并关闭对应的终端标签页；命令已经结束时也会关闭标签。只能关闭这条会话自己开的终端。关闭后不能再读取输出，需要日志时先用 terminal_read 读取。用户交给你的终端不会关，只按 Ctrl+C 停你敲的命令。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'terminal_run 返回的标签 id' } },
      required: ['id'],
      additionalProperties: false
    },
    annotations: acts
  }
] as const

// The output as the model reads it: where it stands, then what it printed.
export function describeOutput(output: TerminalOutput): string {
  const state = output.running ? '还在运行' : `已结束${output.exitCode === null ? '' : `，退出码 ${output.exitCode}`}`
  const body = output.output.trim() ? output.output : '（还没有输出）'
  return `命令：${output.command}\n状态：${state}${output.truncated ? '\n（只保留了最后一部分输出）' : ''}\n\n${body}`
}

const SHARED_STATE: Record<NonNullable<TerminalOutput['shared']>['state'], string> = {
  prompt: '停在提示符，可以敲下一条命令。命令的退出码看不到，需要时敲 echo $?',
  running: '没有回到提示符：可能还在运行，或在等输入（如引号没闭合）。这时敲的内容会发给正在运行的程序；用 terminal_read 加 wait 等它',
  secret: '在等密码、验证码或确认，你不能代填：请用户在终端里输入，然后再读一次',
  screen: '开着占满屏幕的程序（如 tmux、vim、top），看不到画面，也不能往里敲命令：请用户先退出它，或换一个不在 tmux 里的终端',
  ended: '已经结束，不能再用'
}

// A terminal of the user's as the model reads it: which machine it is on now, only its own line can tell.
export function describeShared(output: TerminalOutput): string {
  if (!output.shared) return describeOutput(output)
  const { title, ssh, state, line, at } = output.shared
  return `终端：${ssh ?? title}${at ? ` · ${at}` : ''}${ssh ? '（SSH）' : ''}\n状态：${SHARED_STATE[state]}${line.trim() ? `\n当前行：${line}` : ''}${output.truncated ? '\n（只保留了最后一部分输出）' : ''}\n\n${output.output.trim() ? output.output : '（没有输出）'}`
}

const HOW_TO_SHARE = '需要用某个终端时，请用户在终端面板里选中它，点「交给智能体」。'

export function describeReachable({ terminals, others }: SharedTerminals): string {
  const more = others ? `\n\n另有 ${others} 个终端用户没有交给你，你读不到。${HOW_TO_SHARE}` : ''
  if (!terminals.length) return `用户没有把终端交给这条会话。${more.trim() || HOW_TO_SHARE}`
  return `用户交给这条会话的终端：\n${terminals.map(({ id, title, cwd, ssh }) => `- ${id}：${ssh ? `SSH ${ssh}` : `${title}，在这台电脑的 ${cwd}`}`).join('\n')}${more}`
}

// How long a run waits before reading what the command printed first: long enough to catch one
// that fails at once, short of a call the agent would think hung.
const FIRST_OUTPUT_MS = 1500

type WithCore = <T>(work: (rpc: RpcConnection) => Promise<T>) => Promise<T>

// The terminal tools for one conversation, each a call to core.
export function terminalToolsOverCore(withCore: WithCore, conversationId: string, settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): TerminalTools {
  const attempt = async (work: () => Promise<ToolOutcome>): Promise<ToolOutcome> => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof RpcError && error.reason === 'terminal-not-found') {
        return { text: '没有这个终端，或者它不归这条会话用（用户可能已经关掉或收回了）。', isError: true }
      }
      return { text: `没能完成：${error instanceof Error ? error.message : String(error)}`, isError: true }
    }
  }
  const typeIn = async (id: string, command: string): Promise<ToolOutcome> => {
    const typed = await withCore((rpc) => rpc.call('terminals.type', { conversationId, id, command }))
    switch (typed.outcome) {
      case 'typed': return { text: `已在用户交给你的终端里敲下这条命令。\n${describeShared(typed.output)}` }
      case 'unseen': return { text: `没有敲：这个终端里有你还没读过的变化（用户可能刚操作过，也可能连接断开、回到了另一台机器）。先看下面的内容和当前行，命令仍然合适再调用一次。\n${describeShared(typed.output)}` }
      case 'held': return { text: `没有敲。${typed.output.shared?.state === 'running' ? '终端里正在运行的不是你敲的命令，或有一行用户没输完的内容：请用户处理，回到提示符后再敲。' : ''}\n${describeShared(typed.output)}`, isError: true }
      case 'busy': return { text: '没有敲：用户正在这个终端里输入，或有一行没敲完的内容。稍后再试，或请用户先处理那一行。', isError: true }
      case 'awaiting': return { text: '等待用户确认：已在对话里请用户确认这条命令。先停下，等用户同意后再用同样的命令调用一次。' }
      case 'denied': return { text: '用户没有同意敲这条命令。', isError: true }
    }
  }
  return {
    call: (kind, args) => attempt(async () => {
      if (kind === 'run') {
        const { command, cwd } = z.object({ command: z.string(), cwd: z.string().optional() }).parse(args)
        const run = await withCore((rpc) => rpc.call('terminals.run', { conversationId, command, ...(cwd ? { cwd } : {}) }))
        if (run.outcome === 'awaiting') return { text: '等待用户确认：已在对话里请用户确认这条命令。先停下，等用户同意后再用同样的命令调用一次。' }
        if (run.outcome === 'denied') return { text: '用户没有同意运行这条命令。', isError: true }
        await settle(FIRST_OUTPUT_MS)
        const first = await withCore((rpc) => rpc.call('terminals.read', { conversationId, id: run.terminal.id }))
        return {
          text: `已在终端面板里为这条会话开了一个标签运行它，用户能看到。\n标签 id：${run.terminal.id}\n工作目录：${run.terminal.cwd}\n` +
            `用 terminal_read 读之后的输出，用 terminal_stop 停止并关闭标签。\n\n${describeOutput(first)}`
        }
      }
      if (kind === 'type') {
        const { id, command } = z.object({ id: z.string(), command: z.string() }).parse(args)
        return typeIn(id, command)
      }
      if (kind === 'read') {
        const { id, tail, wait } = z.object({ id: z.string().optional(), tail: z.number().optional(), wait: z.number().optional() }).parse(args)
        if (!id) return { text: describeReachable(await withCore((rpc) => rpc.call('terminals.shared', { conversationId }))) }
        return { text: describeShared(await withCore((rpc) => rpc.call('terminals.read', { conversationId, id, ...(tail ? { tail } : {}), ...(wait ? { wait } : {}) }))) }
      }
      const { id } = z.object({ id: z.string() }).parse(args)
      const stopped = await withCore((rpc) => rpc.call('terminals.stop', { conversationId, id, close: true }))
      if (stopped.interrupted) return { text: '已经按了 Ctrl+C，终端还开着。用 terminal_read 看它停了没有。' }
      return { text: stopped.closed ? '命令已停止，终端标签已关闭。' : '命令已停止；当前后台版本会保留终端标签。' }
    })
  }
}
