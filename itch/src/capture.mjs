// Captures the footage for the itch.io kit by PLAYING the game: a production build (no dev handles,
// no debug panels, no Danboru values) in headless Chrome, driven only by input events: mouse clicks
// on the menu buttons and the movement keys, decided by the bot in bot.mjs from what is on screen.
// Nothing is forced: the player can be hit and can fall, no boss is given or taken durability, no
// trait is severed from outside, no function of the game is replaced. The script only WATCHES the
// game's state (to know when to take a picture) and holds keys.
//
//   npx vite build --mode capture --base=./ --outDir itch/capture-build
//   node itch/src/capture.mjs      (a bot plays; bosses using a hooked-square curve are not filmed: see DENY)
// Needs Google Chrome. Node 22 (global WebSocket). Writes itch/raw/*.png (stage stills at 2x, one
// whole-window still) and itch/raw/clip/ (screencast frames around each moment) with clip.json.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decide } from './bot.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BUILD = join(ROOT, 'capture-build')
const RAW = join(ROOT, 'raw')
const CLIP = join(RAW, 'clip')
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const W = 1800 // a large window: the stage scales with its height (the canvas redraws at its shown size),
const H = 1240 // so the footage is sharp when the game fills a 1080p frame
const DSF = 1
const MAX_SECONDS = +process.env.CAPTURE_SECONDS || 900
let SCW = 0
let SCH = 0
// Curves whose coarse form is a chain of square hooks (the Hilbert curve at orders 2-3, the Heighway
// dragon, the Lévy C curve). At thumbnail size and in rotation they can be misread as a symbol nobody
// wants on a store page. The game keeps them; the public media never show a boss that uses one, as
// melee shape or as muzzle. (A boss is only skipped for the pictures: it is still played and fought.)
const DENY = ['hilbert', 'dragon', 'levy']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }

if (!existsSync(join(BUILD, 'index.html'))) throw new Error('build first: npx vite build --mode capture --base=./ --outDir itch/capture-build')
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (p.endsWith('/')) p += 'index.html'
  const file = resolve(BUILD, '.' + p)
  if (!file.startsWith(BUILD) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const URL_ = `http://127.0.0.1:${server.address().port}/`

const profile = mkdtempSync(join(tmpdir(), 'fallen-itch-'))
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--mute-audio', '--no-first-run', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' })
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
  const ring = [] // the last few seconds of screencast frames, kept so a clip can start BEFORE its moment
  const open = [] // clips still collecting
  const done = {}
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Page.screencastFrame') {
      const f = { data: msg.params.data, t: msg.params.metadata.timestamp }
      ring.push(f)
      while (ring.length && f.t - ring[0].t > 4) ring.shift()
      for (const c of open) c.frames.push(f)
      send('Page.screencastFrameAck', { sessionId: msg.params.sessionId })
    }
  })
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const n = ++id
      pending.set(n, (msg) => (msg.error ? rej(new Error(method + ': ' + msg.error.message)) : res(msg.result)))
      ws.send(JSON.stringify({ id: n, method, params }))
    })
  const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value
  const waitFor = async (expr, ms = 60000) => {
    for (let t = 0; t < ms; t += 200) {
      if (await js(expr)) return
      await sleep(200)
    }
    throw new Error('timed out waiting for ' + expr)
  }

  // ---- input: real events only
  const KEYS = { up: ['w', 'KeyW', 87], down: ['s', 'KeyS', 83], left: ['a', 'KeyA', 65], right: ['d', 'KeyD', 68], focus: ['Shift', 'ShiftLeft', 16] }
  const held = new Set()
  const hold = async (want) => {
    for (const [name, [key, code, vk]] of Object.entries(KEYS)) {
      const on = !!want[name]
      if (on && !held.has(name)) await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk })
      if (!on && held.has(name)) await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk })
      on ? held.add(name) : held.delete(name)
    }
  }
  const tap = async (key, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk })
  }
  const click = async (selector) => {
    const r = await js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 })
  }

  // ---- pictures
  const stageRect = () => js(`(() => { const r = document.querySelector('.stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
  const stills = []
  const still = async (name, whole = false) => {
    const clip = whole ? { x: 0, y: 0, width: W, height: H, scale: 1 } : await stageRect().then((r) => ({ x: r.x, y: r.y, width: r.w, height: r.h, scale: 1 }))
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip })
    writeFileSync(join(RAW, name), Buffer.from(data, 'base64'))
    stills.push(name)
    console.log('still', name)
  }
  // a clip of the screencast: `pre` seconds before this moment and `post` after
  const clip = (name, pre, post) => {
    if (done[name] || open.some((c) => c.name === name)) return
    const now = ring.length ? ring[ring.length - 1].t : 0
    open.push({ name, pre, post, cueT: now, frames: ring.filter((f) => now - f.t <= pre) })
    console.log('clip', name)
  }
  const dims = (buf) => {
    for (let i = 2; i < buf.length; ) {
      if (buf[i] !== 0xff) {
        i++
        continue
      }
      const m = buf[i + 1]
      if (m >= 0xc0 && m <= 0xc2) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)]
      i += 2 + buf.readUInt16BE(i + 2)
    }
    return [0, 0]
  }
  const learnSize = () => {
    // the screencast's normal frame size is the most common one among the frames so far
    const count = new Map()
    for (const f of ring) {
      const [w, h] = dims(Buffer.from(f.data, 'base64'))
      count.set(w + 'x' + h, (count.get(w + 'x' + h) || 0) + 1)
    }
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]
    if (best) [SCW, SCH] = best[0].split('x').map(Number)
  }
  const flush = () => {
    if (!SCW) learnSize()
    for (let i = open.length - 1; i >= 0; i--) {
      const c = open[i]
      const last = c.frames.length ? c.frames[c.frames.length - 1].t : c.cueT
      if (last - c.cueT < c.post) continue
      open.splice(i, 1)
      mkdirSync(join(CLIP, c.name), { recursive: true })
      const t0 = c.frames[0].t
      const frames = []
      c.frames.forEach((f, k) => {
        const buf = Buffer.from(f.data, 'base64')
        const [w, h] = dims(buf)
        if (w !== SCW || h !== SCH) return // Chrome resizes the stream while a clipped screenshot is taken (the size is learnt from the first frames, below)
        const file = `${c.name}/f${String(k).padStart(5, '0')}.jpg`
        writeFileSync(join(CLIP, file), buf)
        frames.push({ file, t: +(f.t - t0).toFixed(3) })
      })
      done[c.name] = { cue: +(c.cueT - t0).toFixed(3), duration: frames.length ? frames[frames.length - 1].t : 0, frames }
      console.log('wrote clip', c.name, frames.length, 'frames')
    }
  }

  rmSync(RAW, { recursive: true, force: true })
  mkdirSync(CLIP, { recursive: true })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DSF, mobile: false })
  await send('Page.navigate', { url: URL_ })
  await waitFor('!!window.__game && document.fonts.status === "loaded"')
  await waitFor('!__game.supply.waiting', 180000) // the first boss's fairness proof
  await sleep(2500)
  await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W * DSF, maxHeight: H * DSF, everyNthFrame: 1 })
  // the menu has a boss of its own going on behind it: take the pictures when it is a safe one
  const attractSafe = async () => {
    for (let i = 0; i < 600; i++) {
      const kinds = await js(`__game.boss.def.layers.map((L) => L.melee || L.spawner || L.type)`)
      if (!kinds.some((k) => DENY.includes(k))) return
      await sleep(500)
    }
    throw new Error('the menu boss stayed unsuitable for 5 minutes')
  }
  await attractSafe()
  await still('01_title.png') // the menu
  await click('button.play')
  await sleep(500)
  await attractSafe()
  await still('02_difficulty.png') // Normal in gold, Hard in red
  const rect = await stageRect()
  await js(`window.__decide = ${decide.toString()}; window.__prev = ''`)
  await click('.choice.normal')

  // ---- play
  const taken = new Set()
  const OBS = `(() => {
    const g = __game, b = g.boss, w = g.world
    const i = b ? b.currentTrait() : -1
    const spots = i >= 0 ? b.spots[i] : []
    const d = (g.mode === 'fight') ? __decide(g, __prev) : null
    if (d) __prev = d.key
    return { deny: g.arsenal.melee.map((e) => e.key), mode: g.mode, code: b.def.code, kinds: b.def.layers.map((L) => L.melee || L.spawner || L.type), age: b.age, phase: b.phase.id, bosses: g.run.bosses, bullets: w.bullets.length, spots: b.activeSpots().length,
      broken: spots.filter((h) => h <= 0).length, left: b.left, banner: g.banner ? g.banner.text : '', d }
  })()`
  const seen = { codes: [], ok: [], max: 0, broken: 0, fightT0: 0 }
  const t0 = Date.now()
  let lastMode = ''
  while ((Date.now() - t0) / 1000 < MAX_SECONDS) {
    const o = await js(OBS)
    await hold(o.d || {})
    if (o.mode !== lastMode) {
      lastMode = o.mode
      if (o.mode === 'fight') seen.fightT0 = Date.now()
    }
    const fightT = o.mode === 'fight' ? (Date.now() - seen.fightT0) / 1000 : 0
    const risky = o.kinds.some((k) => DENY.includes(k))
    // the player's own swing is drawn too: a hooked curve inherited from an earlier boss would show up in
    // every later picture, so the run is restarted (the game's own Restart key) until the arsenal is clean
    const carries = o.deny.some((k) => DENY.includes(k))
    if (!seen.codes.includes(o.code) && o.mode === 'intro') {
      seen.codes.push(o.code)
      seen.max = 0 // the densest moment is measured per boss
      if (risky || carries) console.log('not filming', o.code, o.kinds.join(','), carries ? '(the player carries ' + o.deny.join(',') + ')' : '')
      else seen.ok.push(o.code)
    }
    if (carries && o.mode === 'fight' && Date.now() - (seen.restart || 0) > 9000) {
      seen.restart = Date.now()
      console.log('restarting the run: the player carries', o.deny.join(','))
      await hold({})
      await tap('r', 'KeyR', 82)
    }
    const bn = risky || carries ? 0 : seen.ok.indexOf(o.code) + 1 // 0: a boss or a swing whose shape is not shown
    const once = async (name, cond, fn) => {
      if (bn > 0 && cond && !taken.has(name)) {
        taken.add(name)
        await fn()
      }
    }
    await once(`intro${bn}`, o.mode === 'intro' && o.age > 0.7, async () => clip(`intro${bn}`, 0.7, 4))
    await once(`introstill${bn}`, o.mode === 'intro' && o.age > 1.5 && bn <= 3, async () => {
      if (bn === 1) await still('03_intro.png')
    })
    seen.max = o.mode === 'fight' ? Math.max(seen.max, o.bullets) : seen.max
    if (bn >= 1 && bn <= 6) {
      // the densest moment of the first bosses: the bullet count at its highest so far, after the fight has got going
      await once('dense', o.mode === 'fight' && fightT > 4 && o.bullets >= Math.max(45, seen.max * 0.9), async () => {
        clip('dense', 2.5, 3)
        await still('04_dense.png')
      })
    }
    await once('spots', o.mode === 'fight' && fightT > 3 && o.spots >= 3 && bn >= 1 && bn <= 3, async () => still('05_spots.png'))
    if (o.broken > seen.broken) {
      seen.broken = o.broken
      await once('weak', true, async () => clip('weak', 3, 2.5))
    }
    if (o.mode !== 'fight') seen.broken = 0
    await once('fury', o.phase === 'fury' && o.mode === 'fight', async () => {
      clip('fury', 0.4, 4.2)
      await sleep(450)
      await still('06_fury.png')
    })
    await once('purified', o.phase === 'bare' && o.mode === 'fight', async () => {
      clip('purified', 0.4, 3.6)
      await sleep(450)
      await still('07_purified.png')
    })
    await once(`down${bn}`, o.mode === 'won', async () => {
      clip(`boss_down${bn}`, 0.8, 4)
      await sleep(900)
      if (bn === 1) await still('09_boss_down.png')
      if (bn === 3) await still('11_run.png') // the score and the bosses fallen, in the stage's corner
    })
    for (const k of [2, 3]) await once(`shape${k}`, bn === k && o.mode === 'fight' && fightT > 4, async () => still(`10_boss${k}.png`))
    await once('fell', o.mode === 'lost', async () => {
      clip('fell', 1, 3)
      await sleep(1300)
      await still('11_fell.png')
    })
    flush()
    const need = ['intro1', 'dense', 'weak', 'fury', 'purified', 'down1', 'down3']
    if (need.every((k) => taken.has(k)) && bn >= 3 && !open.length) break
    if (taken.has('fell') && !open.length) break
    await sleep(35)
  }
  await hold({})
  await sleep(4500)
  flush()
  await send('Page.stopScreencast')
  const summary = await js(`({ bosses: __game.run.bosses, score: __game.run.score, mode: __game.mode })`)
  writeFileSync(join(RAW, 'clip.json'), JSON.stringify({ window: { w: SCW, h: SCH }, stage: { x: (rect.x * SCW) / W, y: (rect.y * SCH) / H, w: (rect.w * SCW) / W, h: (rect.h * SCH) / H }, stills, clips: done, summary }, null, 1))
  console.log('done', JSON.stringify(summary), [...taken].join(','))
} finally {
  ws?.close()
  chrome.kill('SIGKILL')
  server.close()
  await sleep(500)
  rmSync(profile, { recursive: true, force: true })
}
