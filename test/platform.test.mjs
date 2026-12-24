import test from 'node:test'
import assert from 'node:assert/strict'
import { Game } from '../src/game/Game.js'
import { Emitter } from '../src/core/events.js'
import { Store } from '../src/core/storage.js'
import { Input } from '../src/game/Input.js'
import { STEP } from '../src/core/config.js'
import { createPlatform } from '../src/platform/danboru.js'
import { EVENTS, ACHIEVEMENTS, RESOURCES, AVATARS } from '../metaru/catalogue.mjs'

const tick = () => new Promise((r) => setTimeout(r, 0))
const fair = { request: (level) => Promise.resolve({ seed: 2000 + level * 13, intensity: 0.5, report: { minViable: 1, meanViable: 1, scenarios: 1, horizon: 16, speedFrac: 0.6, margin: 4 } }), reset() {} }

test('without the public Danboru values the platform is a no-op and the game plays', async () => {
  const p = createPlatform({})
  assert.equal(p.state.enabled, false)
  const events = new Emitter()
  const game = new Game({ store: new Store(null), events, input: new Input(), fairClient: fair })
  const off = p.attach(game, events)
  await tick()
  game.start()
  await tick()
  assert.equal(game.mode, 'intro')
  off()
  p.destroy()
})

test('the game emits what the Danboru events are built from: run, win, inherit, abandon', async () => {
  const events = new Emitter()
  const seen = []
  for (const n of ['run', 'win', 'inherit', 'abandon', 'sever', 'lose']) events.on(n, (x) => seen.push([n, x]))
  const g = new Game({ store: new Store(null), events, input: new Input(), fairClient: fair })
  await tick()
  g.start()
  await tick()
  g.player.inv = 1e9
  for (let i = 0; i < 3.2 / STEP; i++) g.update(STEP)
  assert.equal(g.mode, 'fight')
  for (let i = 0; i < 20000 && g.mode === 'fight'; i++) {
    g.damageBoss({ x: g.boss.x, y: g.boss.y + 60, a: 0 }, 1)
    if (g.boss.stagger > 0) g.update(STEP) // the stagger after a sever or phase change must pass
  }
  assert.equal(g.mode, 'won')
  const names = seen.map(([n]) => n)
  assert.equal(names[0], 'run')
  assert.ok(names.includes('sever'))
  assert.ok(names.indexOf('win') < names.indexOf('inherit'))
  const inh = seen.find(([n]) => n === 'inherit')[1]
  assert.ok(['spawner', 'motion', 'mod', 'shot', 'melee'].includes(inh.slot))
  assert.ok(['new', 'upgrade', 'kept'].includes(inh.kind))
  assert.equal(g.run.bosses, 1) // boss_defeated reads bosses_in_run after the win
  g.restartRun()
  assert.equal(seen.filter(([n]) => n === 'abandon').length, 1)
})

test('the catalogue: every achievement rule reads a declared event and property; keys are unique', () => {
  const ev = new Map(EVENTS.map((e) => [e.key, e]))
  for (const a of ACHIEVEMENTS) {
    const e = ev.get(a.rule.event)
    assert.ok(e, `${a.key}: ${a.rule.event} is declared`)
    for (const c of a.rule.where || []) assert.ok(c.property in e.properties, `${a.key}: ${c.property}`)
    if (a.rule.property) assert.ok(a.rule.property in e.properties)
  }
  assert.ok(ACHIEVEMENTS.reduce((n, a) => n + a.points, 0) <= 1000)
  for (const list of [RESOURCES, ACHIEVEMENTS, AVATARS]) assert.equal(new Set(list.map((x) => x.key)).size, list.length)
  assert.equal(new Set(RESOURCES.map((r) => r.display_name)).size, RESOURCES.length, 'resource names are distinct')
})

/* ---- the player network on SDK 0.8.0: sign-in through its accounts module, against a fake server ---- */
function fakeServer({ providers = ['google'] } = {}) {
  const calls = []
  const settings = { external: { email: true, anonymous_users: true, ...Object.fromEntries(providers.map((p) => [p, true])) } }
  const json = (status, body) => ({ status, headers: { get: () => null }, text: async () => (body === null ? '' : JSON.stringify(body)), json: async () => body })
  const fetch = async (url, init = {}) => {
    const path = url.replace('https://api.test', '')
    const body = init.body ? JSON.parse(init.body) : null
    const auth = init.headers?.Authorization
    calls.push({ path, body, auth })
    if (path === '/auth/v1/settings') return json(200, settings)
    if (path === '/auth/v1/signup') return json(200, { access_token: 'login-token', refresh_token: 'r1', expires_in: 3600, user: { id: '11111111-1111-4111-8111-111111111111', is_anonymous: true, created_at: new Date().toISOString() } })
    if (path === '/auth/v1/logout') return json(204, null)
    if (path === '/rest/v1/rpc/link_game') return json(200, { account_id: 'acc-1' })
    if (path === '/rest/v1/rpc/get_my_account') return json(200, { account_id: 'acc-1', handle: 'moth-77', status: 'guest' })
    if (path === '/rest/v1/rpc/network_achievements_list') return json(200, [{ key: 'first_blood', display_name: 'First blood', points: 10, unlocked_at: '2026-01-01' }])
    if (path === '/rest/v1/rpc/ingest_events') return json(200, { accepted: body.p_batch.events.length })
    if (path === '/rest/v1/rpc/record_consent') return json(200, {})
    return json(404, { message: 'not found: ' + path })
  }
  return { fetch, calls }
}
const ENV = { VITE_GJ_API_URL: 'https://api.test', VITE_GJ_API_KEY: 'public-key', VITE_GJ_APP_KEY: 'app_test' }
const WIN = { location: { origin: 'https://game.test', pathname: '/fallen/', href: 'https://game.test/fallen/' } }
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms))

test('SDK 0.8.0 is the one installed, and the platform learns the sign-in methods the server has on', async () => {
  const { SDK_VERSION } = await import('@danboru/web-sdk')
  assert.equal(SDK_VERSION, '0.8.0')
  const srv = fakeServer({ providers: ['google', 'discord'] })
  const p = createPlatform(ENV, { window: WIN, fetch: srv.fetch })
  await settle()
  assert.deepEqual(p.state.methods, { magicLink: true, guest: true, providers: ['google', 'discord'], embedded: false })
  p.destroy()
})

test('guest sign-in: the game is linked, the account read, and achievements listed with the player\'s token', async () => {
  const srv = fakeServer()
  const p = createPlatform(ENV, { window: WIN, fetch: srv.fetch })
  await settle()
  await p.signInGuest()
  await settle()
  assert.equal(p.state.user, '11111111-1111-4111-8111-111111111111')
  assert.equal(p.state.guest, true)
  assert.deepEqual(p.state.account, { id: 'acc-1', handle: 'moth-77' })
  const paths = srv.calls.map((c) => c.path)
  assert.ok(paths.indexOf('/rest/v1/rpc/link_game') < paths.indexOf('/rest/v1/rpc/get_my_account'), 'link first, then read the account')
  const link = srv.calls.find((c) => c.path === '/rest/v1/rpc/link_game')
  assert.equal(link.body.p_app_key, 'app_test')
  assert.equal(link.body.p_client.sdk_version, '0.8.0')
  assert.equal(link.body.p_client.platform_key, 'web')
  const ach = srv.calls.find((c) => c.path === '/rest/v1/rpc/network_achievements_list')
  assert.equal(ach.auth, 'Bearer login-token', 'the network call carries the signed-in token')
  assert.equal(p.state.achievements.length, 1)
  p.destroy()
})

test('events: nothing is sent before consent or after decline; after Allow they carry the login and the account', async () => {
  const srv = fakeServer()
  const events = new Emitter()
  const p = createPlatform(ENV, { window: WIN, fetch: srv.fetch })
  const game = { aimMode: 'normal', run: { bosses: 1, noHit: true, score: 5 }, lifeCount: () => 3, boss: { def: {} } }
  p.attach(game, events)
  await settle()
  await p.signInGuest()
  await settle()
  const sent = () => srv.calls.filter((c) => c.path === '/rest/v1/rpc/ingest_events').flatMap((c) => c.body.p_batch.events)
  events.emit('run')
  await settle(60)
  assert.equal(sent().length, 0, 'no choice yet: nothing is sent')
  p.denyConsent()
  events.emit('run')
  await settle(60)
  assert.equal(sent().length, 0, 'declined: nothing is sent')
  p.grantConsent()
  events.emit('run')
  events.emit('hit')
  await settle(60)
  p.destroy() // flushes
  await settle(60)
  const evs = sent()
  const names = evs.map((e) => e.key)
  assert.ok(names.includes('run_started') && names.includes('player_hit'), `sent: ${names}`)
  const run = evs.find((e) => e.key === 'run_started')
  assert.equal(run.props.aim_mode, 'normal')
  assert.equal(run.login_id, '11111111-1111-4111-8111-111111111111')
  assert.equal(JSON.stringify(evs).includes('@'), false, 'no email or personal text in any event')
})

test('sign-out forgets the login; a restored session is linked again on the next page load', async () => {
  const srv = fakeServer()
  const mem = new Map()
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) }
  const g = globalThis.localStorage
  globalThis.localStorage = storage
  try {
    const a = createPlatform(ENV, { window: WIN, fetch: srv.fetch })
    await settle()
    await a.signInGuest()
    await settle()
    a.destroy()
    // a new page load: the stored session is picked up with no sign-in
    const b = createPlatform(ENV, { window: WIN, fetch: srv.fetch })
    await settle(80)
    assert.equal(b.state.user, '11111111-1111-4111-8111-111111111111')
    assert.equal(b.state.account.id, 'acc-1')
    await b.signOut()
    await settle()
    assert.equal(b.state.user, null)
    assert.equal(b.state.account, null)
    b.destroy()
  } finally {
    if (g === undefined) delete globalThis.localStorage
    else globalThis.localStorage = g
  }
})

test('no Supabase client any more: sign-in is the SDK\'s', async () => {
  const pkg = JSON.parse((await import('node:fs')).readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.dependencies['@supabase/supabase-js'], undefined)
  assert.match(pkg.dependencies['@danboru/web-sdk'], /0\.8/)
})

test('inside a frame (itch.io) only the guest start is offered; on its own page every method is', async () => {
  const { isEmbedded } = await import('../src/platform/danboru.js')
  assert.equal(isEmbedded({ top: {}, self: {} }), true, 'a different top window is a frame')
  const w = {}
  w.top = w
  w.self = w
  assert.equal(isEmbedded(w), false)
  assert.equal(isEmbedded(null), false)
  const framed = createPlatform(ENV, { window: { ...WIN, top: {}, self: {} }, fetch: fakeServer({ providers: ['google', 'discord'] }).fetch })
  await settle()
  assert.deepEqual(framed.state.methods, { magicLink: false, guest: true, providers: [], embedded: true })
  framed.destroy()
})

test('the itch.io link is in the store page only when that page is public', async () => {
  const run = async (flag) => {
    const code = `if (${JSON.stringify(flag)}) process.env.FALLEN_ITCH_PUBLIC = ${JSON.stringify(flag)}; const m = await import('./metaru/listing.mjs'); console.log(JSON.stringify({ links: m.LISTING.links ?? null, url: m.ITCH_URL }))`
    const { execFileSync } = await import('node:child_process')
    return JSON.parse(execFileSync('node', ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' }))
  }
  assert.deepEqual(await run(''), { links: null, url: 'https://fujimi-studio.itch.io/fallen' })
  assert.deepEqual((await run('1')).links, { itch: 'https://fujimi-studio.itch.io/fallen' })
})
