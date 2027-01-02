import { describe, expect, it } from 'vitest'
import type { LaunchHost } from '@antumi/protocol/node'
import { nodeLaunchHost } from '@antumi/protocol/node'
import { sshLaunch } from './ssh-terminal'

const host = (platform: NodeJS.Platform, files: string[]): LaunchHost => ({ ...nodeLaunchHost, platform, isExecutable: (file) => files.includes(file) })
const mac = host('darwin', ['/opt/homebrew/bin/ssh', '/usr/bin/ssh'])
const env = { PATH: '/opt/homebrew/bin:/usr/bin', SHELL: '/bin/zsh' }
const noAgent = async () => null

describe('sshLaunch', () => {
  it('runs the ssh of the user\'s terminal with the server alone, no option of ours', async () => {
    expect(await sshLaunch('root@box', env, mac, noAgent)).toEqual({ command: '/opt/homebrew/bin/ssh', args: ['--', 'root@box'], env: {} })
  })

  it('takes the key agent the user\'s shell names, and does without when it gives none', async () => {
    const asked: string[] = []
    const launch = await sshLaunch('box', env, mac, async (shell) => { asked.push(shell); return '/tmp/agent.sock' })
    expect(launch.env).toEqual({ SSH_AUTH_SOCK: '/tmp/agent.sock' })
    expect(asked).toEqual(['/bin/zsh'])
    expect((await sshLaunch('box', env, mac, async () => { throw new Error('no shell') })).env).toEqual({})
  })

  it('prefers the system\'s ssh on Windows, else one on PATH, and asks no shell there', async () => {
    const system = 'D:\\Win\\System32\\OpenSSH\\ssh.exe'
    const git = 'C:\\Git\\usr\\bin\\ssh.exe'
    const windows = { Path: 'C:\\Git\\usr\\bin', SystemRoot: 'D:\\Win', SHELL: 'bash' }
    const ask = async () => { throw new Error('asked') }
    expect((await sshLaunch('box', windows, host('win32', [system, git]), ask)).command).toBe(system)
    expect((await sshLaunch('box', windows, host('win32', [git]), ask)).command.toLowerCase()).toBe(git.toLowerCase())
  })

  it('says when there is no ssh, and refuses what is no server', async () => {
    await expect(sshLaunch('box', env, host('linux', []), noAgent)).rejects.toMatchObject({ reason: 'ssh-unavailable' })
    for (const bad of ['', '-oProxyCommand=evil', 'a b', 'a\nb', 'x'.repeat(256)]) await expect(sshLaunch(bad, env, mac, noAgent), bad).rejects.toThrow()
  })
})
