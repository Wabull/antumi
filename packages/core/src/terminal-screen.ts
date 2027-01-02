// What a terminal the user works in shows, read from what it printed: an agent the user handed it to
// gets plain text, and a guess at where it stands. Only the line being written is followed as a screen
// would; a program that draws over several lines is told apart only when it takes the whole screen.

export type ScreenState = 'prompt' | 'running' | 'secret' | 'screen'

const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u
const FULL_SCREEN = /\x1b\[\?(?:1049|1047|47)([hl])/g
// Titles and other strings a terminal acts on rather than shows.
const STRINGS = /\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)?/g

// One printed line as it ended up: written over, moved back in and erased from, as shells do while a
// command is typed. before: what stands left of the cursor, without a prompt's right-hand side.
function drawn(line: string): { text: string; before: string } {
  let cells: string[] = []
  let at = 0
  const put = (value: string) => {
    while (cells.length < at) cells.push(' ')
    cells[at++] = value
  }
  for (const [part] of line.matchAll(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]?|[\s\S]/gu)) {
    if (part === '\r') at = 0
    else if (part === '\b') at = Math.max(0, at - 1)
    else if (part === '\t') at = (Math.floor(at / 8) + 1) * 8
    else if (part.startsWith('\x1b[')) {
      const given = part.slice(2, -1).split(';').map((each) => Number.parseInt(each, 10))
      const count = Math.min(given[0] || 1, 1000)
      switch (part.at(-1)) {
        case 'C': at += count; break
        case 'D': at = Math.max(0, at - count); break
        case 'G': at = count - 1; break
        // Another line of the screen: what was here is not this line's.
        case 'H': case 'f': cells = []; at = Math.min(given[1] || 1, 1000) - 1; break
        case 'K': case 'J':
          if (!given[0]) cells.length = Math.min(cells.length, at)
          else if (given[0] === 1) cells.fill(' ', 0, at + 1)
          else cells = []
          break
        case 'P': cells.splice(at, count); break
        case '@': if (at < cells.length) cells.splice(at, 0, ...Array<string>(count).fill(' ')); break
        case 'X': for (let each = at; each < Math.min(at + count, cells.length); each++) cells[each] = ' '; break
      }
    } else if (part >= ' ' && part !== '\x7f' && !part.startsWith('\x1b')) {
      put(part)
      if (WIDE.test(part)) put('')
    }
  }
  return { text: cells.join('').trimEnd(), before: cells.slice(0, at).join('') }
}

// What was printed while a program had the whole screen is its drawing, not output.
function withoutFullScreens(raw: string): string {
  let kept = ''
  let from: number | null = 0
  for (const match of raw.matchAll(FULL_SCREEN)) {
    if (match[1] === 'h' && from !== null) {
      kept += raw.slice(from, match.index)
      from = null
    } else if (match[1] === 'l') from ??= match.index + match[0].length
  }
  return from === null ? kept : kept + raw.slice(from)
}

// The end of what was printed, as the user reads it, at most that many characters.
export function readableOutput(raw: string, tail: number): { text: string; truncated: boolean } {
  const printed = withoutFullScreens(raw).replace(STRINGS, '')
  // Escapes take room the text does not; a cut starts at a line, never inside one of them.
  const room = tail * 8 + 4096
  const cut = printed.length > room
  const from = cut ? printed.indexOf('\n', printed.length - room) + 1 : 0
  const text = printed.slice(from).split('\n').map((line) => /[\x00-\x1f\x7f]/.test(line) ? drawn(line).text : line.trimEnd()).join('\n').replace(/^\n+|\n+$/g, '')
  return { text: text.slice(-tail), truncated: cut || text.length > tail }
}

// The line being written, up to the cursor.
export function currentLine(raw: string): string {
  const printed = withoutFullScreens(raw.slice(-16_384)).replace(STRINGS, '')
  return drawn(printed.slice(printed.lastIndexOf('\n') + 1)).before
}

const ASKS_SECRET = /(?:pass(?:word|phrase|code|wort)|\b(?:one-time|[mt]?otp|mfa|2fa|pin|tokens?|secrets?|credentials?)\b|\b(?:api|access|secret|private|license|recovery|security|auth\w*|verification|backup|login|sms|email)[ _-]?(?:keys?|codes?)\b|\benter (?:the |your |a )?(?:\d+-digit )?code\b|senha|contraseña|mot de passe|пароль|パスワード|비밀번호|암호|密\s*码|口\s*令|验证码|动态码|安全码|授权码|[密秘]钥|凭[证据])[^:：?？\n]{0,120}[:：?？]\s*$/i
const ASKS_HOST_KEY = /\(yes\/no(?:\/\[fingerprint\])?\)\??\s*$|'yes', 'no' or the fingerprint:\s*$/i
// A digit before % is a progress figure.
// The private-use range is where prompt themes keep their arrows.
const LOOKS_LIKE_PROMPT = /(?:[$#❯➜»✗✔λ▶►›⟩⮞\ue000-\uf8ff]|(?:^|[^\d\s])\s?%|[^>\s]>|^>>>)\s*$/

// A shell waiting for the rest of a command (an open quote, a loop): a bare >, or what zsh, mysql and
// Python call it. What is typed next goes on with that command.
const WANTS_MORE = /^\s*(?:>|->|\.\.\.|(?:[a-z]+ )*(?:[dbs]?quote|(?:dash|no)?heredoc|cmdsubst|braceparam|math|pipe|cmdand|cmdor|cursh|subsh|array|function|for|foreach|while|until|repeat|select|case|if|then|elif|else|try|always)>)\s*$/

// The account and machine a prompt names, or null for one that does not say. localhost is every machine.
export function placeOf(prompt: string): string | null {
  const place = /(?<![\w.@/-])[\w.+-]+@([\w][\w.-]*)/.exec(prompt)
  return place && !/^localhost\b/i.test(place[1] ?? '') ? place[0] : null
}

// Whether two lines are the same place to type: the same account and machine, or where neither says, the
// same line, a clock in it aside.
export function sameSpot(one: string, other: string): boolean {
  const places = [placeOf(one), placeOf(other)]
  return places[0] || places[1] ? places[0] === places[1] : steady(one) === steady(other)
}

export function steady(line: string): string {
  return line.replace(/\d/g, '0').trimEnd()
}

// What ssh and its like say as a connection ends: the shell after it is another machine's.
export function saysGoodbye(output: string): boolean {
  return /\bConnection to \S+ closed|\bConnection (?:reset|closed) by |client_loop: send disconnect|Broken pipe|\bmosh did not shut down|\[mosh is exiting/i.test(output)
}

// Commands after which the shell may be another account's or machine's.
export function mayMove(command: string): boolean {
  return /\b(?:ssh|mosh|telnet|su|sudo|doas|exec|attach|run|chroot|nsenter|wsl|machinectl|login|logout|exit|newgrp|screen|tmux)\b/.test(command)
}

export type Screen = { state: ScreenState; line: string; certain: boolean }

// prompt: the line as it last stood with the shell waiting. certain: it stands so again, rather than
// only looking like one.
export function screenOf(raw: string, prompt: string | null): Screen {
  if (inFullScreen(raw)) return { state: 'screen', line: '', certain: true }
  const line = currentLine(raw)
  if (ASKS_SECRET.test(line) || ASKS_HOST_KEY.test(line)) return { state: 'secret', line, certain: true }
  if (line.trim() && prompt !== null && line === prompt) return { state: 'prompt', line, certain: true }
  return { state: LOOKS_LIKE_PROMPT.test(line) && !WANTS_MORE.test(line) ? 'prompt' : 'running', line, certain: false }
}

function inFullScreen(raw: string): boolean {
  const last = (set: 'h' | 'l') => Math.max(...['1049', '1047', '47'].map((mode) => raw.lastIndexOf(`\x1b[?${mode}${set}`)))
  return last('h') > last('l')
}

// What the terminal itself answers a program that asks (where the cursor is, what it can do, which
// window has the focus, where the mouse went): sent as keystrokes are, but typed by nobody.
const REPORTS = /\x1b\[\??[\d;]*[Rcn]|\x1b\[[IO]|\x1b\[<[\d;]*[Mm]|\x1b\[M[\s\S]{3}|\x1b\[\?[\d;]*\$y|\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\)/g

export function keystrokes(data: string): string {
  return data.includes('\x1b') ? data.replace(REPORTS, '') : data
}

const RECALLED = '\u2191'

// What of a line the user has typed and not yet entered, after these keystrokes as well. Keys that edit
// it otherwise are passed over: it says whether something is there, and how it ends, not what it is.
export function unfinished(before: string, typed: string): string {
  let line = before
  let pasting = false
  for (const [part] of typed.matchAll(/\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[\s\S]|\x1b[\s\S]?|[\s\S]/gu)) {
    if (part === '\x1b[200~') pasting = true
    else if (part === '\x1b[201~') pasting = false
    // An earlier command, brought back.
    else if (/^\x1b(?:\[|O)[AB]$/.test(part)) line ||= RECALLED
    else if (part === '\r' || part === '\n') line = pasting ? `${line} ` : ''
    else if (part === '\x03' || part === '\x15') line = ''
    else if (part === '\x7f' || part === '\b') line = line.slice(0, -1)
    else if (part >= ' ' && !part.startsWith('\x1b')) line += part
  }
  return line.slice(-1000)
}
