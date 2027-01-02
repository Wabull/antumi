import os from 'node:os'
import path from 'node:path'
import { SshDestination } from '@antumi/protocol'
import { askLoginShellVariable, envValue, nodeLaunchHost, resolveCommand, type LaunchHost } from '@antumi/protocol/node'
import { Rejection } from './rejection'

// What ssh exits with when it could not connect or sign in, or lost the connection; any other code is
// that of the last command run on the server.
export const SSH_FAILED = 255

// A slow rc file is not worth a longer wait: without its answer ssh still asks for a password.
const AGENT_WAIT_MS = 3000

// The ssh the user's own terminal runs. On Windows the system's, whose agent is the one that holds the
// user's keys, before one on PATH, such as Git's.
function sshCommand(env: NodeJS.ProcessEnv, host: LaunchHost): string {
  const system = host.platform === 'win32'
    ? path.win32.join(envValue(env, 'SystemRoot', 'win32') ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
    : null
  const file = system && host.isExecutable(system) ? system : resolveCommand('ssh', os.homedir(), env, host)
  if (!file) throw new Rejection('ssh-unavailable', '这台电脑上找不到 ssh。')
  return file
}

// How a terminal on a server is started: by ssh itself, no shell between, and with no option of ours, so
// that it does what `ssh <destination>` does in the user's terminal, their config included. The agent
// that holds their keys is asked of their shell, as only its rc file may name it.
export async function sshLaunch(
  destination: string,
  env: NodeJS.ProcessEnv = process.env,
  host: LaunchHost = nodeLaunchHost,
  askAgent: (shell: string) => Promise<string | null> = (shell) => askLoginShellVariable(shell, 'SSH_AUTH_SOCK', AGENT_WAIT_MS)
): Promise<{ command: string; args: string[]; env: Record<string, string> }> {
  const args = ['--', SshDestination.parse(destination)]
  const command = sshCommand(env, host)
  const agent = host.platform === 'win32' || !env.SHELL ? null : await askAgent(env.SHELL).catch(() => null)
  return { command, args, env: agent ? { SSH_AUTH_SOCK: agent } : {} }
}
