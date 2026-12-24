// A player that plays by INPUT ONLY, for the itch.io footage: it looks at the game's state the way a
// person looks at the screen and answers with the same five keys (up, down, left, right, focus).
// It has no invulnerability, no damage cheat and no way to change the game; it only returns which
// keys to hold. `decide` is one self-contained function (no imports) so it can run in the page
// (itch/src/capture.mjs ships its source to the browser) and in Node (itch/src/botsim.mjs).
//
// How it chooses: from nine headings, with and without focus, it looks 0.4 s ahead (the ship's own
// velocity easing included) and scores what it would meet: bullets and thorn satellites by their
// straight-line paths, live hazards by the game's own hit test with a margin, the telegraphed
// beams and shapes by geometry, the walls, and a mild pull to stay below the boss (so the thick
// central stream points straight at it). It keeps the cheapest.
export function decide(g, prevKey = '') {
  const W = 540
  const H = 960
  const PR = 3.4
  const BR = 3.4
  const TR = 5
  const p = g.player
  const b = g.boss
  const w = g.world
  const none = { up: false, down: false, left: false, right: false, focus: false, key: 'stay' }
  if (!p || !p.alive || !b || b.dead || (g.mode !== 'fight' && g.mode !== 'intro')) return none

  // everything that can hit us, once
  const bl = []
  for (const e of w.bullets) {
    const dx = e.x - p.x
    const dy = e.y - p.y
    if (dx * dx + dy * dy > 330 * 330) continue
    bl.push(e)
  }
  const ang = (a) => Math.atan2(Math.sin(a), Math.cos(a))
  const teleCost = (x, y) => {
    let c = 0
    for (const R of b.layers) {
      if (R.off) continue
      const L = R.L
      if (L.type === 'rays' && R.vis.stage >= 1 && R.vis.angles) {
        const width = R.vis.stage === 2 ? R.vis.width : L.width * 0.7
        for (const a of R.vis.angles) {
          const qx = x - b.x
          const qy = y - b.y
          const t = qx * Math.cos(a) + qy * Math.sin(a)
          const d = t < 0 ? Math.hypot(qx, qy) : Math.abs(qx * Math.sin(a) - qy * Math.cos(a))
          if (d < width / 2 + PR + 16) c += 400
          else if (d < width / 2 + PR + 40) c += 20
        }
      } else if (L.type === 'melee' && R.vis.stage === 1 && R.shapes) {
        for (const sh of R.shapes) {
          const d = Math.hypot(x - sh.x, y - sh.y)
          if (sh.k === 0) {
            if (d < sh.r + PR + 16) c += 300
          } else if (sh.k === 1) {
            if (d < sh.rad + PR + 16 && Math.abs(ang(Math.atan2(y - sh.y, x - sh.x) - sh.a)) < sh.half + 0.3) c += 300
          } else if (d < sh.R * 1.05 + 30) c += 40 // a ring will expand through here
        }
      }
    }
    return c
  }

  const dirs = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]]
  const T = 0.4
  const N = 8
  const dt = T / N
  let best = null
  for (const focus of [false, true]) {
    for (const [dx, dy] of dirs) {
      if (focus && dx === 0 && dy === 0) continue
      const sp = focus ? 130 : 300
      let x = p.x
      let y = p.y
      let vx = p.vx || 0
      let vy = p.vy || 0
      const ease = 1 - Math.exp(-dt * 20)
      let cost = focus ? 0.6 : 0
      for (let k = 1; k <= N; k++) {
        vx += (dx * sp - vx) * ease
        vy += (dy * sp - vy) * ease
        x = Math.min(W - 16, Math.max(16, x + vx * dt))
        y = Math.min(H - 16, Math.max(16, y + vy * dt))
        const t = k * dt
        const wt = 1 / (1 + k * 0.12)
        for (const e of bl) {
          const bx = e.x + Math.cos(e.a) * e.s * t
          const by = e.y + Math.sin(e.a) * e.s * t
          const c = Math.hypot(bx - x, by - y) - (PR + BR)
          if (c < 0) cost += 2000 * wt
          else if (c < 26) cost += ((26 - c) * (26 - c)) * 0.9 * wt
          if (e.th >= 0 && e.bt) {
            const a2 = e.th + e.bt.p.w * (e.age + t)
            const sx = bx + Math.cos(a2) * e.bt.p.rho
            const sy = by + Math.sin(a2) * e.bt.p.rho
            const cs = Math.hypot(sx - x, sy - y) - (PR + TR)
            if (cs < 0) cost += 2000 * wt
            else if (cs < 26) cost += ((26 - cs) * (26 - cs)) * 0.9 * wt
          }
        }
        if (k % 2 === 0) {
          if (w.hazardAt(x, y, PR + 16)) cost += 900 * wt
          cost += teleCost(x, y) * wt
        }
        // the walls
        const m = Math.min(x - 16, W - 16 - x, y - 16, H - 16 - y)
        if (m < 40) cost += (40 - m) * (40 - m) * 0.08
      }
      // stay below the boss, out of melee reach
      const homeY = Math.min(H - 70, b.y + 320)
      cost += Math.abs(x - b.x) * 0.012 + Math.abs(y - homeY) * 0.006
      const db = Math.hypot(x - b.x, y - b.y)
      if (db < 120) cost += (120 - db) * 0.6
      const key = `${dx},${dy},${focus ? 1 : 0}`
      if (key !== prevKey) cost += 1.2 // keep a heading unless another is clearly better
      if (!best || cost < best.cost) best = { cost, dx, dy, focus, key }
    }
  }
  return { up: best.dy < -0.3, down: best.dy > 0.3, left: best.dx < -0.3, right: best.dx > 0.3, focus: best.focus, key: best.key }
}
