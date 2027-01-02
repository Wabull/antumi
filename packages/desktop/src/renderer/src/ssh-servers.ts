import { SshDestination, type SshConfigHost } from '@antumi/protocol'

// A server the terminal panel can connect to: what ssh is given, and what its config says it stands for.
export type SshServer = { destination: string; address: string | null }

export const MAX_RECENT_SSH_SERVERS = 8

export function withRecentServer(recent: readonly string[], destination: string): string[] {
  return [destination, ...recent.filter((each) => each !== destination)].slice(0, MAX_RECENT_SSH_SERVERS)
}

function configAddress({ alias, hostName, user, port }: SshConfigHost): string | null {
  if (!hostName && !user && !port) return null
  return `${user ? `${user}@` : ''}${hostName ?? alias}${port && port !== '22' ? `:${port}` : ''}`
}

// What the menu offers for what is typed, in the order it is shown; Enter takes the first. `typed` is the
// query as a server of its own, `typedFirst` when it reads as an address: root@10.0.0.1 must not connect
// to a root@10.0.0.12 that merely contains it. Nor must a name typed in full to a longer one.
export function offeredServers(query: string, recent: readonly string[], config: readonly SshConfigHost[]): {
  recent: SshServer[]
  config: SshServer[]
  typed: string | null
  typedFirst: boolean
  invalid: boolean
} {
  const text = query.trim()
  const addresses = new Map(config.map((host) => [host.alias, configAddress(host)]))
  const needle = text.toLowerCase()
  const exactFirst = (a: SshServer, b: SshServer) => Number(b.destination === text) - Number(a.destination === text)
  const pick = (destinations: readonly string[]) => destinations
    .map((destination) => ({ destination, address: addresses.get(destination) ?? null }))
    .filter(({ destination, address }) => destination.toLowerCase().includes(needle) || address?.toLowerCase().includes(needle))
    .toSorted(exactFirst)
  const known = recent.includes(text) || addresses.has(text)
  const valid = SshDestination.safeParse(text).success
  return {
    recent: pick(recent),
    config: pick([...addresses.keys()].filter((alias) => !recent.includes(alias))),
    typed: valid && !known ? text : null,
    typedFirst: /@|:\/\//.test(text),
    invalid: text !== '' && !valid
  }
}

// The server Enter connects to.
export function firstServer(text: string, offered: ReturnType<typeof offeredServers>): string | null {
  const listed = [...offered.recent, ...offered.config]
  const exact = listed.find((server) => server.destination === text.trim())
  if (exact) return exact.destination
  return (offered.typedFirst ? offered.typed : null) ?? listed[0]?.destination ?? offered.typed
}
