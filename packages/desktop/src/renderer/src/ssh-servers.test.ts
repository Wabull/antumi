import { describe, expect, it } from 'vitest'
import { firstServer, MAX_RECENT_SSH_SERVERS, offeredServers, withRecentServer } from './ssh-servers'

const config = [{ alias: 'web', hostName: '10.0.0.12', user: 'root' }, { alias: 'web-old' }, { alias: 'db', hostName: 'db.internal', port: '2222' }]
const enter = (query: string, recent: string[] = []) => firstServer(query, offeredServers(query, recent, config))

describe('offeredServers', () => {
  it('lists what was used last apart from the rest of the config, each once, with its address', () => {
    const offered = offeredServers('', ['web', 'root@box'], config)
    expect(offered.recent).toEqual([{ destination: 'web', address: 'root@10.0.0.12' }, { destination: 'root@box', address: null }])
    expect(offered.config).toEqual([{ destination: 'web-old', address: null }, { destination: 'db', address: 'db.internal:2222' }])
    expect(offered).toMatchObject({ typed: null, invalid: false })
  })

  it('finds a server by its name or its address', () => {
    expect(offeredServers('INTERNAL', [], config).config.map((server) => server.destination)).toEqual(['db'])
  })

  it('refuses what ssh would not take as a server', () => {
    for (const bad of ['-oProxyCommand=x', 'a b']) expect(offeredServers(bad, [], config)).toMatchObject({ typed: null, invalid: true })
  })
})

describe('firstServer', () => {
  it('never connects an address to one that only contains it', () => {
    expect(enter('root@10.0.0.1')).toBe('root@10.0.0.1')
    expect(enter('root@10.0.0.1', ['root@10.0.0.12'])).toBe('root@10.0.0.1')
    expect(enter('ssh://root@box:2222')).toBe('ssh://root@box:2222')
  })

  it('takes a name typed in full, in either list, then the first that matches', () => {
    expect(enter('web', ['web-old'])).toBe('web')
    expect(enter('inter')).toBe('db')
    expect(enter('newbox')).toBe('newbox')
    expect(enter('a b')).toBeNull()
  })
})

it('keeps the servers used last, the newest first and each once', () => {
  expect(withRecentServer(['a', 'b'], 'b')).toEqual(['b', 'a'])
  expect(withRecentServer(Array.from({ length: 8 }, (_, i) => `h${i}`), 'new')).toHaveLength(MAX_RECENT_SSH_SERVERS)
})
