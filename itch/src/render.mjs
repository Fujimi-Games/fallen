// Renders the itch.io art from art.html with headless Chrome over the DevTools protocol.
//   node itch/src/render.mjs stills      cover, banner, icon and the numbered screenshots
//   node itch/src/render.mjs trailer     video/frames/*.jpg (then: sh itch/src/encode.sh)
// art.html is served from a small local server (it fetches the captured clip's index); nothing
// outside itch/ is served.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const TYPES = { '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }

const server = createServer((req, res) => {
  const file = resolve(ROOT, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/^\/itch/, '')))
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}/src/art.html`

const profile = mkdtempSync(join(tmpdir(), 'fallen-art-'))
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--mute-audio', '--no-first-run', 'about:blank'], { stdio: 'ignore' })
let ws
try {
  let port
  for (let i = 0; i < 150 && !port; i++) {
    await sleep(200)
    try {
      port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]
    } catch {}
  }
  const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
  ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0
  const pending = new Map()
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  })
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const n = ++id
      pending.set(n, (msg) => (msg.error ? rej(new Error(method + ': ' + msg.error.message)) : res(msg.result)))
      ws.send(JSON.stringify({ id: n, method, params }))
    })
  const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value
  await send('Page.enable')
  await send('Runtime.enable')

  async function open(query, w, h, scale) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false })
    await send('Page.navigate', { url: `${BASE}?${query}&w=${w}&h=${h}` })
    for (let i = 0; i < 100 && !(await js('window.__READY === true')); i++) await sleep(100)
    await js(`document.fonts.ready.then(() => Promise.all([...document.images].map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r })))))`)
    await sleep(250)
  }
  const grab = async (out, w, h, format = 'png') => {
    const { data } = await send('Page.captureScreenshot', { format, quality: 94, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } })
    writeFileSync(out, Buffer.from(data, 'base64'))
    console.log('wrote', out.replace(ROOT + '/', ''))
  }

  const mode = process.argv[2] || 'stills'
  if (mode === 'stills') {
    mkdirSync(join(ROOT, 'cover'), { recursive: true })
    mkdirSync(join(ROOT, 'screenshots'), { recursive: true })
    await open('scene=cover', 630, 500, 2)
    await grab(join(ROOT, 'cover/fallen-cover-630x500@2x.png'), 630, 500)
    await open('scene=banner', 1920, 540, 1)
    await grab(join(ROOT, 'cover/fallen-banner-1920x540.png'), 1920, 540)
    await open('scene=icon', 512, 512, 1)
    await grab(join(ROOT, 'cover/fallen-icon-512.png'), 512, 512)
    const shots = ['title', 'aim', 'intro', 'dense', 'spots', 'fury', 'purified', 'inherit', 'shapes', 'summary']
    for (const [i, s] of shots.entries()) {
      await open(`scene=shot-${s}`, 1920, 1080, 1)
      await grab(join(ROOT, `screenshots/${String(i + 1).padStart(2, '0')}-${s}.png`), 1920, 1080)
    }
  } else {
    const fps = 30
    const dir = join(ROOT, 'video/frames')
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    await open('scene=trailer', 1920, 1080, 1)
    await js('window.render(0)') // loads the clip index and lays out the timeline
    const total = await js('window.__TOTAL')
    const n = Math.round(total * fps)
    for (let f = 0; f < n; f++) {
      await js(`window.render(${f / fps})`)
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 1 } })
      writeFileSync(join(dir, `f${String(f).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'))
      if (f % 150 === 0) console.log('frame', f, '/', n)
    }
    console.log('frames done', n)
  }
} finally {
  ws?.close()
  chrome.kill('SIGKILL')
  server.close()
  await sleep(400)
  rmSync(profile, { recursive: true, force: true })
}
