import { glob, open } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SshDestination, type SshConfigHost } from '@antumi/protocol'

// The servers the user's ~/.ssh/config names, to choose from. Read as text and never through `ssh -G`:
// that runs what the config's `Match exec` says, and opening a menu should run nothing. ssh alone
// decides what an alias means once it connects; what is shown here is only what its entry says.

const MAX_DEPTH = 16
const MAX_FILES = 64
const MAX_FILE_BYTES = 1024 * 1024
const MAX_HOSTS = 200

// Code hosts, which take a login for git alone.
const GIT_HOST = /(?:^|\.)(?:github\.com|gitlab\.com|bitbucket\.org|gitee\.com)$/i

// A line's keyword, lowercased, and its arguments, as OpenSSH splits them: one `=` may follow the
// keyword, quotes hold spaces, and a # that starts an argument ends the line.
export function configLine(line: string): { keyword: string; args: string[] } | null {
  const head = /^\s*([^\s="#]+)\s*(?:=\s*)?/.exec(line)
  if (!head?.[1]) return null
  const args: string[] = []
  for (const [word] of line.slice(head[0].length).matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)) {
    if (word.startsWith('#')) break
    args.push(word.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'))
  }
  return { keyword: head[1].toLowerCase(), args }
}

async function readText(file: string): Promise<string | null> {
  const handle = await open(file, 'r').catch(() => null)
  if (!handle) return null
  try {
    const info = await handle.stat()
    return info.isFile() && info.size <= MAX_FILE_BYTES ? await handle.readFile('utf8') : null
  } catch {
    return null
  } finally {
    await handle.close()
  }
}

// An Include's files: ~ and paths from ~/.ssh, as ssh takes them, wildcards filled in.
async function included(pattern: string, home: string): Promise<string[]> {
  const file = /^~(?=$|[\\/])/.test(pattern) ? path.join(home, pattern.slice(1)) : path.resolve(home, '.ssh', pattern)
  if (!/[*?[]/.test(file)) return [file]
  const found: string[] = []
  try {
    for await (const each of glob(process.platform === 'win32' ? file.replaceAll('\\', '/') : file)) {
      if (found.push(each) >= MAX_FILES) break
    }
  } catch {
    // A folder that cannot be read names no servers.
  }
  return found.sort()
}

export async function sshConfigHosts(home = os.homedir()): Promise<SshConfigHost[]> {
  const hosts = new Map<string, SshConfigHost>()
  const read = new Set<string>()
  const visit = async (file: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || read.size >= MAX_FILES || read.has(file)) return
    read.add(file)
    const text = await readText(file)
    if (text === null) return
    // The entry the lines below belong to; ssh keeps the first value it meets.
    let entry: SshConfigHost[] = []
    for (const line of text.split(/\r?\n/)) {
      const parsed = configLine(line)
      const [value] = parsed?.args ?? []
      if (!parsed || value === undefined) continue
      switch (parsed.keyword) {
        case 'host':
          entry = []
          for (const alias of parsed.args) {
            if (/[*?!]/.test(alias) || hosts.has(alias) || !SshDestination.safeParse(alias).success) continue
            const host: SshConfigHost = { alias }
            hosts.set(alias, host)
            entry.push(host)
          }
          break
        case 'match': entry = []; break
        case 'hostname': for (const host of entry) host.hostName ??= value; break
        case 'user': for (const host of entry) host.user ??= value; break
        case 'port': for (const host of entry) host.port ??= value; break
        case 'include':
          for (const pattern of parsed.args) for (const each of await included(pattern, home)) await visit(each, depth + 1)
      }
    }
  }
  await visit(path.join(home, '.ssh', 'config'), 0)
  return [...hosts.values()].filter((host) => host.user !== 'git' && !GIT_HOST.test(host.hostName ?? host.alias)).slice(0, MAX_HOSTS)
}
