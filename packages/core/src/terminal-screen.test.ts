import { describe, expect, it } from 'vitest'
import { currentLine, keystrokes, placeOf, readableOutput, sameSpot, saysGoodbye, screenOf, unfinished } from './terminal-screen'

const ESC = '\x1b'
const PASTE = `${ESC}[200~`
const PASTED = `${ESC}[201~`

describe('what a terminal shows', () => {
  it('reads a line as it ended up once it was typed over', () => {
    expect(readableOutput(`box$ lss\b${ESC}[K -a\r\n10%\r100%\r\nfile\r\nbox$ `, 1000)).toEqual({ text: 'box$ ls -a\n100%\nfile\nbox$', truncated: false })
    expect(readableOutput(`${ESC}]0;title\x07${ESC}[32mok${ESC}[0m${ESC}(B\r\n`, 1000).text).toBe('ok')
    // zsh's mark for a last line that did not end, wiped again before the prompt.
    expect(readableOutput(`done\r\n${ESC}[7m%${ESC}[27m${' '.repeat(40)}\r \r~ % `, 1000).text).toBe('done\n~ %')
    expect(readableOutput(`a密${ESC}[2D码\r\n`, 1000).text).toBe('a码')
  })

  it('leaves out what a whole-screen program drew, and says what was cut', () => {
    expect(readableOutput(`$ vim\r\n${ESC}[?1049h~ ~ drawing${ESC}[?1049l$ ls\r\n`, 1000).text).toBe('$ vim\n$ ls')
    expect(readableOutput('one\ntwo', 3)).toEqual({ text: 'two', truncated: true })
    const long = readableOutput('line\n'.repeat(20_000), 400)
    expect(long.text).toHaveLength(400)
    expect(long.truncated).toBe(true)
  })

  it('takes the line up to the cursor, without a prompt\'s right-hand side', () => {
    expect(currentLine(`\r\n❯ ${ESC}[20Cmain${ESC}[24D`)).toBe('❯ ')
    expect(currentLine('a\r\nroot@box:/srv# ')).toBe('root@box:/srv# ')
  })

  it.each(['box$ ', 'root@box:/srv# ', '~/app % ', '❯ ', 'PS C:\\Users\\me> ', 'mysql> ', '>>> ', ' main \ue0b0 ', '▶ '])('takes %j for a prompt', (line) => {
    expect(screenOf(`out\r\n${line}`, null)).toMatchObject({ state: 'prompt', certain: false })
  })

  it.each(['', 'Downloading 45%', 'building…', '> ', 'dquote> ', 'for then cmdsubst> ', '    -> ', 'Continue? [Y/n] '])('takes %j for something still running', (line) => {
    expect(screenOf(`out\r\n${line}`, null).state).toBe('running')
  })

  it('knows the very prompt a command was typed at, whatever it looks like', () => {
    expect(screenOf('out\r\nready: ', 'ready: ')).toMatchObject({ state: 'prompt', certain: true })
  })

  it.each(['root@box\'s password: ', '[sudo] password for dev: ', 'Enter passphrase for key \'/k\': ', 'Verification code: ', '请输入密码：', '[sudo] senha para dev: ', 'Enter your secret key: ', 'AWS Access Key ID [None]: ', 'Enter MFA code: ', 'API key: ', 'Enter the 6-digit code: ', 'Secret? ', '请输入密钥：',
    'Are you sure you want to continue connecting (yes/no/[fingerprint])? ', 'Please type \'yes\', \'no\' or the fingerprint: '])('leaves %j to the user', (line) => {
    expect(screenOf(`out\r\n${line}`, line).state).toBe('secret')
  })

  it('tells the machine a prompt is on, and whether two lines are the same place', () => {
    expect(placeOf('root@prod:/srv# ')).toBe('root@prod')
    expect(placeOf('[dev@web-1.example.com ~]$ ')).toBe('dev@web-1.example.com')
    expect(placeOf('root@localhost:~# ')).toBeNull()
    expect(placeOf('❯ ')).toBeNull()
    expect(sameSpot('dev@box:~$ ', 'dev@box:/srv$ ')).toBe(true)
    expect(sameSpot('dev@box:~$ ', 'dev@laptop:~$ ')).toBe(false)
    expect(sameSpot('12:01 ❯ ', '12:02 ❯ ')).toBe(true)
    expect(sameSpot('box$ ', 'prod$ ')).toBe(false)
  })

  it('hears a connection end', () => {
    expect(saysGoodbye('logout\nConnection to prod closed.\n❯')).toBe(true)
    expect(saysGoodbye('client_loop: send disconnect: Broken pipe')).toBe(true)
    expect(saysGoodbye('3 connections closed')).toBe(false)
  })

  it('does not take a printed word for the question', () => {
    expect(screenOf('password: wrong\r\nbox$ ', null).state).toBe('prompt')
  })

  it('tells a program with the whole screen from one that left it', () => {
    expect(screenOf(`$ vim\r\n${ESC}[?1049h~`, '$ ').state).toBe('screen')
    expect(screenOf(`$ vim\r\n${ESC}[?1049h~${ESC}[?1049l$ `, '$ ').state).toBe('prompt')
  })
})

describe('what the user typed', () => {
  it('passes over what the terminal answers by itself', () => {
    expect(keystrokes(`${ESC}[12;5R${ESC}[?62;c${ESC}[I${ESC}[<0;3;4M${ESC}]11;rgb:0/0/0\x07`)).toBe('')
    expect(keystrokes(`l${ESC}[I`)).toBe('l')
  })

  it('follows the line not entered yet', () => {
    expect(unfinished('', 'ls')).toBe('ls')
    expect(unfinished('ls', '\x7f\x7f')).toBe('')
    expect(unfinished('ls', '\r')).toBe('')
    expect(unfinished('rm -rf', '\x03')).toBe('')
    expect(unfinished('', `${ESC}[A`)).not.toBe('')
    expect(unfinished('', `${ESC}[C`)).toBe('')
    expect(unfinished('', `${PASTE}one\rtwo${PASTED}`)).toBe('one two')
  })
})
