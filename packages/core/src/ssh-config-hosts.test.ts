import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { configLine, sshConfigHosts } from './ssh-config-hosts'

describe('sshConfigHosts', () => {
  let home: string
  const write = (file: string, lines: string[], end = '\n') => {
    const target = path.join(home, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, lines.join(end))
  }
  const aliases = async () => (await sshConfigHosts(home)).map((host) => host.alias)

  beforeEach(() => { home = mkdtempSync(path.join(os.tmpdir(), 'antumi-ssh-')) })
  afterEach(() => { rmSync(home, { recursive: true, force: true }) })

  it('lists each server with what its entry says, the first value kept', async () => {
    write('.ssh/config', ['User everyone', 'Host web web-alias', '  HostName = 10.0.0.1', '  User root # admin', '  User late', 'Port 2222', '', 'HOST "db"', '\tHostName db.internal'], '\r\n')
    expect(await sshConfigHosts(home)).toEqual([
      { alias: 'web', hostName: '10.0.0.1', user: 'root', port: '2222' },
      { alias: 'web-alias', hostName: '10.0.0.1', user: 'root', port: '2222' },
      { alias: 'db', hostName: 'db.internal' }
    ])
  })

  it('leaves out patterns, options in disguise and hosts for git alone', async () => {
    write('.ssh/config', ['Host * !bad web-? real', 'Host -oProxyCommand=x', 'Host github.com', 'Host work', 'HostName ssh.github.com', 'Host forge', 'User git', '# Host commented'])
    expect(await aliases()).toEqual(['real'])
  })

  it('gives what a Match says to no server', async () => {
    write('.ssh/config', ['Host web', 'Match host web exec "touch /tmp/never"', 'User other'])
    expect(await sshConfigHosts(home)).toEqual([{ alias: 'web' }])
  })

  it('follows includes, by ~, from ~/.ssh and with wildcards, and ends in a loop', async () => {
    write('.ssh/config', ['Include ~/extra.conf conf.d/*', 'Host last'])
    write('extra.conf', ['Host extra', 'Include config'])
    write('.ssh/conf.d/b', ['Host b'])
    write('.ssh/conf.d/a', ['Host a', 'Include missing'])
    expect(await aliases()).toEqual(['extra', 'a', 'b', 'last'])
  })

  it('is empty without a config', async () => {
    expect(await aliases()).toEqual([])
    mkdirSync(path.join(home, '.ssh', 'config'), { recursive: true })
    expect(await aliases()).toEqual([])
  })
})

it('reads a line as ssh splits it', () => {
  expect(configLine('Include "my files/a" b')).toEqual({ keyword: 'include', args: ['my files/a', 'b'] })
  expect(configLine('Host=web')).toEqual({ keyword: 'host', args: ['web'] })
  expect(configLine('  # Host web')).toBeNull()
  expect(configLine('')).toBeNull()
})
