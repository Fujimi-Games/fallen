// FALLEN on Danboru (Fujimi's player network on Metaru): Fujimi account sign-in,
// analytics events behind consent, and the player's achievements.
//
// It sits beside audio and render: createGame wires it to the game's event bus, and
// the game never calls it. Without the three public VITE_GJ_* values (tests, a build
// for another host) every call is a no-op and the game plays as before. A server that
// is down only means nothing is sent: init never rejects and the game never waits on it.
//
// Public values only: the API URL, the server's public key and this build's app key.
// The app secret never reaches this file or the build.
import { createDanboru, fetchTransport, postgrestRoutes } from '@danboru/web-sdk'
import { createAccounts } from '@danboru/web-sdk/accounts'

const PURPOSES = [
  {
    purpose_id: 'analytics',
    display_name: 'Play statistics',
    lawful_basis: 'consent',
    exemption_class: 'none',
  },
]

export const EMPTY = { enabled: false, consent: 'unset', user: null, guest: false, email: null, account: null, achievements: null, busy: false, message: null, methods: { magicLink: false, guest: false, providers: [], embedded: false } }

// is the game running inside another page's frame (itch.io, an embed)?
export function isEmbedded(win) {
  try {
    return !!win && win.top !== win.self
  } catch {
    return true // a cross-origin top window throws: that is a frame
  }
}

export function createPlatform(env = {}, { appVersion = '0.1.0', window: win = globalThis.window, fetch: fetchImpl } = {}) {
  const url = env.VITE_GJ_API_URL
  const apiKey = env.VITE_GJ_API_KEY
  const appKey = env.VITE_GJ_APP_KEY
  const listeners = new Set()
  let state = { ...EMPTY, enabled: !!(url && apiKey && appKey && win) }
  const set = (patch) => {
    state = { ...state, ...patch }
    for (const fn of listeners) fn(state)
  }
  const api = {
    get state() {
      return state
    },
    subscribe(fn) {
      listeners.add(fn)
      fn(state)
      return () => listeners.delete(fn)
    },
    attach() {
      return () => {}
    },
    grantConsent() {},
    denyConsent() {},
    signInGuest() {},
    signInEmail() {},
    signInProvider() {},
    signOut() {},
    refreshAchievements() {},
    destroy() {},
  }
  if (!state.enabled) return api

  const Danboru = createDanboru() // one client per game, like every other collaborator
  let accounts = null // created after init: a restored session calls setLogin/identify on the client at once

  Danboru.init({
    apiKey: appKey,
    appVersion,
    transport: fetchTransport({
      endpoint: url,
      headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` },
      routes: postgrestRoutes({ appKey }),
      accessToken: () => (accounts ? accounts.accessToken() : null),
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    }),
    consent: { purposes: PURPOSES, defaultPurpose: 'analytics', storagePurpose: 'analytics', noticeVersion: '2026-11-26' },
  })
  // The player's sign-in is the SDK's own (0.7.0+): it signs in, links the game to the player's
  // account and keeps this client in step (setLogin, identify, reset), so none of that is done here.
  accounts = createAccounts({ apiUrl: url, apiKey, appKey, client: Danboru, buildVersion: appVersion, platformKey: 'web', ...(fetchImpl ? { fetch: fetchImpl } : {}) })
  const readConsent = () => set({ consent: Danboru.consent.get('analytics') })
  readConsent()
  const offConsent = Danboru.consent.onChange(readConsent)

  // the words shown to the player when a sign-in step fails (AccountsError.message is already a plain sentence)
  const say = (e) => (e && e.hint && String(e.hint).startsWith('moderation:') ? 'This Fujimi account is restricted in Fallen.' : e?.message || 'Could not reach the Fujimi network. Your game is not affected.')

  // fires after the game is linked to the account, and with null at sign-out
  const offChange = accounts.onChange((player) => {
    if (!player) {
      set({ user: null, guest: false, email: null, account: null, achievements: null })
      return
    }
    set({ user: player.loginId, guest: !!player.guest, email: player.email ?? null, account: { id: player.accountId, handle: player.handle }, message: null })
    api.refreshAchievements()
  })

  // on every page load: finish a provider / emailed-link return, then pick up a stored session, then learn
  // which sign-in methods the server has switched on
  accounts
    .handleRedirect()
    .catch((e) => set({ message: say(e) }))
    .finally(() => {
      const cur = accounts.current()
      if (cur && !state.user) set({ user: cur.loginId, guest: !!cur.guest, email: cur.email ?? null, account: { id: cur.accountId, handle: cur.handle } })
      if (cur) api.refreshAchievements()
    })
  accounts
    .methods()
    .then((m) => {
      // Inside another site's frame (the itch.io page) a sign-in that leaves the page and comes back by
      // an emailed link or a provider cannot return to the frame: only the guest start is offered there.
      const embedded = isEmbedded(win)
      set({ methods: { magicLink: !embedded && !!m.magicLink, guest: !!m.guest, providers: embedded ? [] : m.providers || [], embedded } })
    })
    .catch(() => {})

  // the game's own events, in the names declared in metaru/catalogue.mjs
  api.attach = (game, events) => {
    const fairness = (def) => (def.fairness ? (def.fairness.forced ? 'best_effort' : 'proven') : 'none')
    const offs = [
      events.on('run', () => Danboru.track('run_started', { aim_mode: game.aimMode })),
      events.on('win', () =>
        Danboru.track('boss_defeated', {
          bosses_in_run: game.run.bosses,
          flawless: game.run.noHit,
          aim_mode: game.aimMode,
          run_score: game.run.score,
          fairness: fairness(game.boss.def),
        }),
      ),
      events.on('sever', ({ trait }) => Danboru.track('trait_severed', { category: trait.cat, trait: trait.kind })),
      events.on('planet', () => Danboru.track('weak_spot_broken', {})),
      events.on('phase', ({ phase }) => Danboru.track('phase_entered', { phase: phase.id })),
      events.on('inherit', ({ slot, key, kind }) => Danboru.track('trait_inherited', { slot, trait: key, result: kind })),
      events.on('hit', () => Danboru.track('player_hit', { lives_left: game.lifeCount() })),
      events.on('lose', () => Danboru.track('run_ended', { reason: 'fell', bosses_in_run: game.run.bosses, run_score: game.run.score, aim_mode: game.aimMode })),
      events.on('abandon', () => Danboru.track('run_ended', { reason: 'abandoned', bosses_in_run: game.run.bosses, run_score: game.run.score, aim_mode: game.aimMode })),
      events.on('win', () => setTimeout(() => api.refreshAchievements(), 8000)), // rules run on the server a few seconds after the event lands
    ]
    return () => offs.forEach((off) => off())
  }

  api.grantConsent = () => Danboru.consent.grant('all', { source: 'banner' })
  api.denyConsent = () => (Danboru.consent.get('analytics') === 'granted' ? Danboru.consent.withdraw('all', { source: 'panel' }) : Danboru.consent.deny('all', { source: 'banner' }))

  const busy = async (fn) => {
    set({ busy: true, message: null })
    try {
      await fn()
    } catch (e) {
      set({ message: say(e) })
    } finally {
      set({ busy: false })
    }
  }
  const back = () => win.location.origin + win.location.pathname
  api.signInGuest = () => busy(() => accounts.signInAsGuest())
  // an emailed sign-in link; a guest's progress comes along (the SDK brings it)
  api.signInEmail = (email) =>
    busy(async () => {
      const r = await accounts.sendMagicLink(email, { redirectTo: back() })
      if (r.status === 'check_email') set({ message: `Check ${email} for a link from Fujimi.` })
    })
  // a provider the server has switched on (google, apple, discord, azure): leaves the page and returns to it
  api.signInProvider = (provider) => busy(() => accounts.signInWithProvider(provider, { redirectTo: back() }))
  api.signOut = () => busy(() => accounts.signOut())
  api.refreshAchievements = async () => {
    if (!accounts.current()) return
    const list = await Danboru.achievements.list()
    if (list) set({ achievements: list })
  }
  api.destroy = () => {
    offConsent()
    offChange()
    accounts.destroy()
    Danboru.destroy()
  }
  return api
}
