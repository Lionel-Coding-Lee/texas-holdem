import { createGame, legalActions, act, advance, nextHand, validDeck, variantSnapshot } from './engine.js'
import { chooseAction } from './bots.js'
import { initSquid, awardSquid, prepareSquid } from './squid.js'
import { initHunter, awardHunter, HUNTER_BOUNTY } from './hunter.js'
import { initCash, replenished, startingCash, topUp, validCash } from './cash.js'
import { beginBook, trackSettled, restoreBook, finishMatch } from './career.js'
import { assess } from './study.js'
import { makeReads } from './adaptive.js'
import { AUTO_TAG, pack, parseData, unpack } from './save-codec.js'

export const ORBIT_LIMIT = 10
export const defaults = {
  seats: 8, difficulty: 'normal', startingStack: 2000, escalating: false,
  mode: 'classic', bounty: 1, smallBlind: 10, ante: 0, orbitLimit: ORBIT_LIMIT,
  runTwice: false, straddle: false, bombBB: 5,
}
export const preferences = { speed: 'normal', sound: true, fourColor: false, hud: false }
const names = ['你', '洛奇', '阿奇', '泰格', '米娅', '大熊', '雷欧', '小鹿']
export const seatNames = Object.freeze(names.slice())
const levels = [10, 15, 25, 40, 60, 100, 150, 250, 400, 600, 1000, 1500, 2000, 3000, 5000]
const storageKey = 'holdem.single.v1'
const timed = ['classic', 'squid', 'short', 'bomb', 'double']
const modes = [...timed, 'knockout', 'hunter', 'cash']
const limited = game => timed.includes(game.mode)
const seatedIds = game => game.players.filter(p => !p.out).map(p => p.id)
const inRange = (value, low, high) => Number.isInteger(value) && value >= low && value <= high
function validOptions({ seats, mode, bounty, smallBlind, ante, startingStack, orbitLimit, runTwice, straddle, bombBB, escalating }) {
  const maxBlind = 2 * smallBlind * (escalating ? levels[levels.length - 1] / levels[0] : 1)
  return inRange(seats, 2, names.length) && inRange(smallBlind, 1, 1000) &&
    inRange(ante, 0, 2 * smallBlind) && inRange(startingStack, 1, 99999) && inRange(orbitLimit, 1, 50) &&
    typeof straddle === 'boolean' && typeof runTwice === 'boolean' &&
    Number.isSafeInteger(bombBB) && bombBB > 0 && Number.isSafeInteger(bombBB * maxBlind) &&
    modes.includes(mode) && [1, 2, 5].includes(bounty)
}

function blindFor(options, handNo) {
  if (!options.escalating) return options.smallBlind
  const index = Math.min(Math.floor((handNo - 1) / 8), levels.length - 1)
  return Math.round(options.smallBlind * levels[index] / levels[0])
}

export function newSession(settings = {}, prefs = preferences, previous = null) {
  const options = { ...defaults, ...settings }
  if (!validOptions(options)) throw new RangeError('无效的牌局设置')
  if (options.mode === 'cash') options.escalating = false
  const { seats, startingStack, smallBlind, ante, mode, runTwice, straddle, bombBB } = options
  const game = createGame({
    names: names.slice(0, seats), startingStack, smallBlind, ante, dealer: Math.max(seats - 3, 0),
    mode, runTwice, straddle, bombBB,
  })
  game.orbit = 1
  game.orbitLimit = options.orbitLimit
  game.pendingDealers = seatedIds(game).filter(id => id !== game.dealer)
  game.startingPendingDealers = game.pendingDealers.slice()
  const book = beginBook(previous)
  game.reads = makeReads(book.career.totals.slice(0, seats))
  game.eliminations = game.players.map(() => null)
  if (game.mode === 'squid') initSquid(game, options.bounty)
  if (game.mode === 'hunter') initHunter(game)
  if (game.mode === 'cash') initCash(game, game.players.map(() => startingStack))
  return {
    game, options, prefs: { ...preferences, ...prefs }, past: [], book,
    drills: previous?.drills?.slice() ?? [],
    stats: names.slice(0, seats).map(() => ({ played: 0, won: 0, biggest: 0 })),
  }
}

export function ended(game) {
  if (!game.result) return false
  if (game.mode === 'cash') return game.cash.closed
  if (game.players.filter(p => p.stack > 0).length < 2) return true
  if (!limited(game)) return !game.players[0].stack
  return game.orbit >= game.orbitLimit && !game.pendingDealers.length
}

export function standings(game) {
  // Show the last settled balance while a hand is in progress.
  const rows = game.players.map(({ id, name, stack, committed }) => {
    const balance = game.result ? stack : stack + committed
    const row = { id, name, stack: balance, bustedAt: game.eliminations[id]?.handNo ?? null }
    if (game.hunter) row.points = game.hunter.points[id]
    if (game.cash) {
      row.buyIn = game.cash.buyIns[id]
      row.net = balance - row.buyIn
    }
    return row
  })
  const before = row => game.eliminations[row.id]?.stack ?? 0
  const compare = game.cash ? (a, b) => b.net - a.net
    : (a, b) => b.stack - a.stack || b.bustedAt - a.bustedAt || before(b) - before(a)
  rows.sort(compare)
  rows.forEach((row, i) => {
    row.rank = i && !compare(row, rows[i - 1]) ? rows[i - 1].rank : i + 1
  })
  return rows
}

export const livePlayers = game => game.players.filter(p => !p.out && !p.folded)
export function revealed(game) {
  if (game.result) return game.result.showdown
  const alive = livePlayers(game)
  return game.actor === null && alive.length >= 2 && alive.filter(p => !p.allIn).length < 2
}

function netChange(player, result) {
  return (result?.payouts[player.id] ?? 0) - player.committed + (result?.squid?.delta[player.id] ?? 0)
}

function handChange(player, hand) {
  return netChange(player, hand.result) + replenished(hand, player.id)
}

// The last squid in a batch stays on the table until the next hand. Undo
// this hand's award on a copy, both for new replays and for older saves.
function startingSquid(hand) {
  const squid = hand.result?.squid ?? hand.squid
  if (!squid) return null
  const { winner, delta, ...start } = squid
  start.counts = squid.counts.slice()
  if (winner != null) {
    start.counts[winner]--
    start.remaining++
  }
  return start
}

export function snapshot(game) {
  const { players, handNo, board, result, pot, history, dealer, sb, bb, bigBlind, smallBlind, ante } = game
  const show = revealed(game)
  const recorded = game.cash && result ? { ...result, rebuys: result.rebuys.map(e => ({ ...e })) } : result
  return {
    handNo, board, result: recorded, pot, history, dealer, sb, bb, bigBlind, smallBlind, ante,
    ...variantSnapshot(game),
    orbit: game.orbit, orbitLimit: game.orbitLimit, mode: game.mode, startingSquid: startingSquid(game),
    ...(game.cash ? {startingCash:startingCash(game)} : {}),
    ...(game.hunter ? {startingHunter:{ points: game.hunter.points.map((n, id) =>
      n - (result?.hunter?.delta[id] ?? 0)) }} : {}),
    ...(game.reads ? {reads:makeReads(game.reads)} : {}),
    ...(game.startingPendingDealers ? {startingPendingDealers:game.startingPendingDealers.slice()} : {}),
    players: players.map(p => ({
      id: p.id, name: p.name, out: p.out, folded: p.folded, committed: p.committed,
      startingStack: p.stack - handChange(p, game),
      cards: p.id === 0 || (show && !p.folded) ? p.cards : [],
    })),
  }
}

export function rebuy(session) {
  return session.game.mode === 'cash' && topUp(session, 0)
}

export function cashOut(session) {
  const { game } = session
  if (game.mode !== 'cash' || !game.result || game.cash.closed) return false
  game.cash.closed = game.result.cashOut = true
  finishMatch(session, standings(game))
  return true
}

export function startNext(session) {
  const { game, options, past } = session
  if (!game.result || ended(game)) return false
  if (game.cash) {
    if (!game.players[0].stack) return false
    for (const p of game.players) if (p.id && !p.stack) topUp(session, p.id)
  }
  past.unshift(snapshot(game))
  const limit = game.cash ? 80 : limited(game) ? Math.max(80, options.orbitLimit * options.seats) : 40
  if (past.length > limit) past.pop()
  game.smallBlind = blindFor(options, game.handNo + 1)
  game.bigBlind = game.smallBlind * 2
  nextHand(game)
  prepareSquid(game)
  // The button can repeat after a blind busts. Count each surviving seat once
  // from the first actual dealer, rather than counting hands or seat-zero wraps.
  if (!game.pendingDealers.length) {
    game.orbit++
    game.pendingDealers = seatedIds(game)
  }
  game.pendingDealers = game.pendingDealers.filter(id => id !== game.dealer)
  game.startingPendingDealers = game.pendingDealers.slice()
  game.reads = makeReads(session.book.career.totals.slice(0,game.players.length))
  return true
}

export function step(session, userAction) {
  const { game, options, stats } = session
  if (game.result) return
  if (game.actor === 0) {
    if (userAction) act(game, userAction)
  } else if (game.actor !== null) {
    act(game, chooseAction(game, game.actor, options.difficulty))
  } else {
    advance(game)
    if (!game.result) return
    awardSquid(game)
    awardHunter(game)
    if (game.cash) game.result.rebuys = []
    else game.pendingDealers = game.pendingDealers.filter(id => game.players[id].stack > 0)
    for (const p of game.players) {
      if (p.out) continue
      const entry = stats[p.id]
      const net = netChange(p, game.result)
      if (!game.cash && p.stack === 0) game.eliminations[p.id] = { handNo: game.handNo, stack: p.stack - net }
      entry.played++
      if (game.result.winners.includes(p.id)) entry.won++
      entry.biggest = Math.max(entry.biggest, net)
    }
    trackSettled(session, game, ended(game) ? standings(game) : null)
    assess(session, snapshot(game))
  }
}

export function save(session) {
  try {
    const json = JSON.stringify(session)
    if (json.length < 384 * 1024) {
      try {
        localStorage.setItem(storageKey, json)
        return true
      } catch {
        // A compact representation can still fit on a device near quota.
      }
    }
    localStorage.setItem(storageKey, pack(json, AUTO_TAG))
    return true
  } catch {
    return false
  }
}

function migrateLegacy(data) {
  const { game, options, past, stats } = data
  // Existing matches ended on the human player's elimination. Keep their
  // stakes and blind schedule intact, even if already past the new limit.
  data.legacy = true
  options.mode = game.mode = 'knockout'
  options.bounty = defaults.bounty
  game.orbit = 1
  game.pendingDealers = []
  game.eliminations = game.players.map(p => {
    if (!p.out && (!game.result || p.stack > 0)) return null
    const handNo = stats[p.id].played
    const hand = p.out ? past.find(h => h.handNo === handNo) : game
    return { handNo, stack: hand?.players[p.id].committed ?? 0 }
  })
}

function migrateRules({ game, options, prefs, past }) {
  for (const key of ['smallBlind', 'ante', 'orbitLimit', 'runTwice', 'straddle', 'bombBB']) {
    if (options[key] === undefined) options[key] = defaults[key]
  }
  if (prefs.hud === undefined) prefs.hud = preferences.hud
  if (game.ante === undefined) game.ante = options.ante
  if (game.orbitLimit === undefined) game.orbitLimit = options.orbitLimit
  for (const key of ['runTwice', 'straddle', 'bombBB']) {
    if (game[key] === undefined) game[key] = options[key]
  }
  if (game.straddler === undefined) game.straddler = null
  if (game.board2 === undefined) game.board2 = null
  if (game.sharedCount === undefined) game.sharedCount = 0
  // v1.0 and v1.1 saved only each player's contributions. Walk backwards
  // from this hand's opening balances, even when older hands have expired.
  const balances = game.players.map(p => p.stack - handChange(p, game))
  for (const hand of past) {
    if (hand.runTwice === undefined) Object.assign(hand, variantSnapshot(hand))
    hand.mode ??= game.mode
    hand.orbit ??= 1
    hand.orbitLimit ??= game.orbitLimit
    hand.ante ??= 0
    hand.sb ??= hand.history.find(e => e.type === 'sb').player
    hand.bb ??= hand.history.find(e => e.type === 'bb').player
    if (hand.startingSquid === undefined) hand.startingSquid = startingSquid(hand)
    for (const p of hand.players) {
      balances[p.id] -= handChange(p, hand)
      p.startingStack ??= balances[p.id]
    }
  }
}

function validHunter(game) {
  if (game.mode !== 'hunter') return !game.hunter
  const { players, hunter, result, eliminations } = game
  const points = hunter?.points
  if (!Array.isArray(points) || points.length !== players.length ||
      !points.every(n => Number.isSafeInteger(n) && n >= 0) ||
      points.reduce((a, b) => a + b, 0) !== eliminations.filter(Boolean).length * HUNTER_BOUNTY) return false
  if (!result) return true
  const { delta, awards } = result.hunter
  if (!Array.isArray(delta) || delta.length !== points.length || !Array.isArray(awards) ||
      delta.some((n, id) => !inRange(n, 0, points[id]))) return false
  const check = { ...game, result: { ...result, hunter: null } }
  initHunter(check)
  awardHunter(check)
  return JSON.stringify(check.result.hunter) === JSON.stringify({ delta, awards })
}

function validProgress(game, options) {
  const { players, handNo, eliminations, pendingDealers, orbit, squid } = game
  if (!Number.isInteger(handNo) || handNo < 1 || !Number.isInteger(orbit) || orbit < 1 ||
      game.ante !== options.ante || game.orbitLimit !== options.orbitLimit ||
      game.straddle !== options.straddle || game.bombBB !== options.bombBB || game.runTwice !== options.runTwice ||
      game.smallBlind !== blindFor(options, handNo) || game.bigBlind !== game.smallBlind * 2 ||
      (limited(game) && orbit > game.orbitLimit)) return false
  const eliminated = p => !game.cash && (p.out || (game.result && p.stack === 0))
  if (!Array.isArray(eliminations) || eliminations.length !== options.seats ||
      !players.every(p => {
        const info = eliminations[p.id]
        if (!eliminated(p)) return info === null
        return Number.isInteger(info.handNo) && info.handNo >= 1 && info.handNo <= handNo &&
          Number.isInteger(info.stack) && info.stack >= 0
      })) return false
  if (!Array.isArray(pendingDealers) || new Set(pendingDealers).size !== pendingDealers.length ||
      pendingDealers.some(id => !Number.isInteger(id) || !players[id] ||
        id === game.dealer || eliminated(players[id]))) return false
  if (!validHunter(game)) return false
  if (game.mode !== 'squid') return !squid
  return squid?.bounty === options.bounty && Number.isInteger(squid.unit) && squid.unit > 0 &&
    Number.isInteger(squid.round) && squid.round > 0 && Number.isInteger(squid.total) &&
    squid.total > 0 && squid.total < options.seats &&
    Number.isInteger(squid.remaining) && squid.remaining >= 0 &&
    Array.isArray(squid.counts) && squid.counts.length === options.seats &&
    squid.counts.every(n => Number.isInteger(n) && n >= 0) &&
    squid.counts.reduce((sum, n) => sum + n, squid.remaining) === squid.total
}

// Migrate an isolated, freshly parsed object. This never reads or writes
// storage, so importing a backup can be previewed before replacing a game.
export function restoreSession(data) {
  try {
    if (!data) return null
    const { game, stats, options, past, prefs } = data
    if (options.mode === undefined) migrateLegacy(data)
    migrateRules(data)
    if (!prefs || !Array.isArray(past) || !validOptions(options) || options.mode !== game.mode ||
        stats.length !== options.seats || game.players.length !== options.seats ||
        !validCash(game, options) || !validProgress(game, options) ||
        !Array.isArray(game.history) || !validDeck(game)) return null
    for (const [i, p] of game.players.entries()) {
      if (p.id !== i || p.name !== names[i] || !Number.isSafeInteger(p.stack) || p.stack < 0) return null
    }
    legalActions(game)
    restoreBook(data, ended(game) ? standings(game) : null)
    return data
  } catch {
    return null
  }
}

export function load() {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return null
    const json = raw.startsWith(AUTO_TAG + '.') ? unpack(raw, AUTO_TAG) : raw
    return restoreSession(parseData(json))
  } catch {
    return null
  }
}
