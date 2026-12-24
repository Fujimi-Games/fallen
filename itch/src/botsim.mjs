// Plays the bot (bot.mjs) through the real game, headless and faster than real time, and reports how
// far it gets. No cheats: the same rules, the player can die. Used to tune the bot before filming.
//   node itch/src/botsim.mjs [runs] [maxBosses]
import { Game } from '../../src/game/Game.js'
import { Emitter } from '../../src/core/events.js'
import { Store } from '../../src/core/storage.js'
import { Input } from '../../src/game/Input.js'
import { STEP } from '../../src/core/config.js'
import { findFairBoss } from '../../src/fairness/verify.js'
import { decide } from './bot.mjs'

const runs = +process.argv[2] || 3
const maxBosses = +process.argv[3] || 4
const tick = () => new Promise((r) => setTimeout(r, 0))
const out = []
for (let r = 0; r < runs; r++) {
  const events = new Emitter()
  const log = { hits: 0, sever: 0, planet: 0, wins: 0 }
  events.on('hit', () => log.hits++)
  events.on('sever', () => log.sever++)
  events.on('planet', () => log.planet++)
  events.on('win', () => log.wins++)
  let lost = false
  events.on('lose', () => (lost = true))
  const fair = { request: (level) => Promise.resolve(findFairBoss(level)), reset() {} }
  const g = new Game({ store: new Store(null), events, input: new Input(), fairClient: fair })
  await tick()
  g.start()
  await tick()
  await tick()
  let prev = ''
  let t = 0
  const held = new Set()
  const keys = { up: 'w', down: 's', left: 'a', right: 'd', focus: 'shift' }
  let step = 0
  while (!lost && log.wins < maxBosses && t < 900) {
    if (step % 6 === 0) {
      const d = decide(g, prev)
      prev = d.key
      for (const [k, key] of Object.entries(keys)) {
        if (d[k]) g.input.keys.add(key)
        else g.input.keys.delete(key)
      }
    }
    g.update(STEP)
    t += STEP
    step++
    if (g.mode === 'won' || g.mode === 'lost') await tick() // let the next boss's proof arrive
  }
  out.push({ run: r, seconds: Math.round(t), bosses: g.run.bosses, hits: log.hits, severed: log.sever, spotsBroken: log.planet, lost })
  console.log(JSON.stringify(out[out.length - 1]))
}
