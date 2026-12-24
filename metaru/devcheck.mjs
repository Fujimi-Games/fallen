// A live check of the SDK integration against the DEVELOPMENT app key (.env.development):
//   node metaru/devcheck.mjs --read-only   only reads the server's public sign-in settings
//   node metaru/devcheck.mjs               the full flow: a guest sign-in (creates ONE anonymous
//                                          development account), consent, one event, the achievement list
// Public values only; no secret is read or printed. Never point it at the production key.
import { readFileSync } from 'node:fs'
import { createDanboru, fetchTransport, postgrestRoutes, SDK_VERSION } from '@danboru/web-sdk'
import { createAccounts } from '@danboru/web-sdk/accounts'

const env = Object.fromEntries(
  readFileSync(new URL('../.env.development', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
)
const url = env.VITE_GJ_API_URL
const apiKey = env.VITE_GJ_API_KEY
const appKey = env.VITE_GJ_APP_KEY
const ok = (name, pass, extra = '') => console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${extra ? ' · ' + extra : ''}`) || (pass ? 0 : 1)
let failed = 0
console.log(`@danboru/web-sdk ${SDK_VERSION} · ${url} · app ${appKey}`)

const memory = new Map()
const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) }
const Danboru = createDanboru()
let accounts = null
Danboru.init({
  apiKey: appKey,
  appVersion: 'devcheck',
  transport: fetchTransport({ endpoint: url, headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }, routes: postgrestRoutes({ appKey }), accessToken: () => (accounts ? accounts.accessToken() : null) }),
  consent: { purposes: [{ purpose_id: 'analytics', display_name: 'Play statistics', lawful_basis: 'consent', exemption_class: 'none' }], defaultPurpose: 'analytics', storagePurpose: 'analytics', noticeVersion: '2026-11-26' },
})
accounts = createAccounts({ apiUrl: url, apiKey, appKey, client: Danboru, storage, buildVersion: 'devcheck', platformKey: 'web', window: null, locks: null })

const methods = await accounts.methods()
failed += ok('server sign-in methods', typeof methods.guest === 'boolean', JSON.stringify(methods))
if (process.argv.includes('--read-only')) {
  console.log(failed ? 'FAILED' : 'read-only checks passed (nothing was written)')
  process.exit(failed ? 1 : 0)
}

const me = await accounts.signInAsGuest()
failed += ok('guest sign-in links the game and reads the account', !!(me && me.accountId && me.loginId), me ? `account ${me.accountId} handle ${me.handle}` : '')
Danboru.consent.grant('all', { source: 'devcheck' })
failed += ok('consent granted', Danboru.consent.get('analytics') === 'granted')
Danboru.track('run_started', { aim_mode: 'normal' })
await Danboru.flush?.()
await new Promise((r) => setTimeout(r, 1500))
const list = await Danboru.achievements.list()
failed += ok('achievements list answers with the token', Array.isArray(list), list ? `${list.length} achievements` : 'null')
await accounts.signOut()
failed += ok('sign-out clears the login', accounts.current() === null)
console.log(failed ? 'FAILED' : 'all checks passed')
process.exit(failed ? 1 : 0)
