import { createGame, legalActions, act, advance, nextHand } from './engine.js'
import { chooseAction } from './bots.js'
import { DECK } from './evaluator.js'
import { initSquid, awardSquid, prepareSquid } from './squid.js'
import { beginBook, trackSettled, restoreBook } from './career.js'
import { assess } from './study.js'
import { makeReads } from './adaptive.js'

export const ORBIT_LIMIT = 10
export const defaults = {
  seats: 8, difficulty: 'normal', startingStack: 2000, escalating: false,
  mode: 'classic', bounty: 1, smallBlind: 10, ante: 0, orbitLimit: ORBIT_LIMIT,
}
export const preferences = { speed: 'normal', sound: true, fourColor: false, hud: false }
const names = ['你', '洛奇', '阿奇', '泰格', '米娅', '大熊', '雷欧', '小鹿']
const levels = [10, 15, 25, 40, 60, 100, 150, 250, 400, 600, 1000, 1500, 2000, 3000, 5000]
const storageKey = 'holdem.single.v1'
const limited = game => game.mode === 'classic' || game.mode === 'squid'
const seatedIds = game => game.players.filter(p => !p.out).map(p => p.id)
const inRange = (value, low, high) => Number.isInteger(value) && value >= low && value <= high
function validOptions({ seats, mode, bounty, smallBlind, ante, startingStack, orbitLimit }) {
  return inRange(seats, 2, names.length) && inRange(smallBlind, 1, 1000) &&
    inRange(ante, 0, 2 * smallBlind) && inRange(startingStack, 1, 99999) && inRange(orbitLimit, 1, 50) &&
    ['classic', 'squid', 'knockout'].includes(mode) && [1, 2, 5].includes(bounty)
}

function blindFor(options, handNo) {
  if (!options.escalating) return options.smallBlind
  const index = Math.min(Math.floor((handNo - 1) / 8), levels.length - 1)
  return Math.round(options.smallBlind * levels[index] / levels[0])
}

export function newSession(settings = {}, prefs = preferences, previous = null) {
  const options = { ...defaults, ...settings }
  if (!validOptions(options)) throw new RangeError('无效的牌局设置')
  const { seats, startingStack, smallBlind, ante } = options
  const game = createGame({
    names: names.slice(0, seats), startingStack, smallBlind, ante, dealer: Math.max(seats - 3, 0),
  })
  game.mode = options.mode
  game.orbit = 1
  game.orbitLimit = options.orbitLimit
  game.pendingDealers = seatedIds(game).filter(id => id !== game.dealer)
  game.startingPendingDealers = game.pendingDealers.slice()
  const book = beginBook(previous)
  game.reads = makeReads(book.career.totals.slice(0, seats))
  game.eliminations = game.players.map(() => null)
  if (game.mode === 'squid') initSquid(game, options.bounty)
  return {
    game, options, prefs: { ...preferences, ...prefs }, past: [], book,
    drills: previous?.drills?.slice() ?? [],
    stats: names.slice(0, seats).map(() => ({ played: 0, won: 0, biggest: 0 })),
  }
}

export function ended(game) {
  if (!game.result) return false
  if (game.players.filter(p => p.stack > 0).length < 2) return true
  if (!limited(game)) return !game.players[0].stack
  return game.orbit >= game.orbitLimit && !game.pendingDealers.length
}

export function standings(game) {
  // Show the last settled balance while a hand is in progress.
  const rows = game.players.map(({ id, name, stack, committed }) => ({
    id, name, stack: game.result ? stack : stack + committed,
    bustedAt: game.eliminations[id]?.handNo ?? null,
  }))
  const before = row => game.eliminations[row.id]?.stack ?? 0
  const compare = (a, b) => b.stack - a.stack || b.bustedAt - a.bustedAt || before(b) - before(a)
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
  return {
    handNo, board, result, pot, history, dealer, sb, bb, bigBlind, smallBlind, ante,
    orbit: game.orbit, orbitLimit: game.orbitLimit, mode: game.mode, startingSquid: startingSquid(game),
    ...(game.reads ? {reads:makeReads(game.reads)} : {}),
    ...(game.startingPendingDealers ? {startingPendingDealers:game.startingPendingDealers.slice()} : {}),
    players: players.map(p => ({
      id: p.id, name: p.name, out: p.out, folded: p.folded, committed: p.committed,
      startingStack: p.stack - netChange(p, result),
      cards: p.id === 0 || (show && !p.folded) ? p.cards : [],
    })),
  }
}

export function startNext(session) {
  const { game, options, past } = session
  if (!game.result || ended(game)) return false
  past.unshift(snapshot(game))
  if (past.length > (limited(game) ? Math.max(80, options.orbitLimit * options.seats) : 40)) past.pop()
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
    game.pendingDealers = game.pendingDealers.filter(id => game.players[id].stack > 0)
    for (const p of game.players) {
      if (p.out) continue
      const entry = stats[p.id]
      const net = netChange(p, game.result)
      if (p.stack === 0) game.eliminations[p.id] = { handNo: game.handNo, stack: p.stack - net }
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
    localStorage.setItem(storageKey, JSON.stringify(session))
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
  for (const key of ['smallBlind', 'ante', 'orbitLimit']) {
    if (options[key] === undefined) options[key] = defaults[key]
  }
  if (prefs.hud === undefined) prefs.hud = preferences.hud
  if (game.ante === undefined) game.ante = options.ante
  if (game.orbitLimit === undefined) game.orbitLimit = options.orbitLimit
  // v1.0 and v1.1 saved only each player's contributions. Walk backwards
  // from this hand's opening balances, even when older hands have expired.
  const balances = game.players.map(p => p.stack - netChange(p, game.result))
  for (const hand of past) {
    hand.mode ??= game.mode
    hand.orbit ??= 1
    hand.orbitLimit ??= game.orbitLimit
    hand.ante ??= 0
    hand.sb ??= hand.history.find(e => e.type === 'sb').player
    hand.bb ??= hand.history.find(e => e.type === 'bb').player
    if (hand.startingSquid === undefined) hand.startingSquid = startingSquid(hand)
    for (const p of hand.players) {
      balances[p.id] -= netChange(p, hand.result)
      p.startingStack ??= balances[p.id]
    }
  }
}

function validProgress(game, options) {
  const { players, handNo, eliminations, pendingDealers, orbit, squid } = game
  if (!Number.isInteger(handNo) || handNo < 1 || !Number.isInteger(orbit) || orbit < 1 ||
      game.ante !== options.ante || game.orbitLimit !== options.orbitLimit ||
      game.smallBlind !== blindFor(options, handNo) || game.bigBlind !== game.smallBlind * 2 ||
      (limited(game) && orbit > game.orbitLimit)) return false
  const eliminated = p => p.out || (game.result && p.stack === 0)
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
  if (game.mode !== 'squid') return !squid
  return squid?.bounty === options.bounty && Number.isInteger(squid.unit) && squid.unit > 0 &&
    Number.isInteger(squid.round) && squid.round > 0 && Number.isInteger(squid.total) &&
    squid.total > 0 && squid.total < options.seats &&
    Number.isInteger(squid.remaining) && squid.remaining >= 0 &&
    Array.isArray(squid.counts) && squid.counts.length === options.seats &&
    squid.counts.every(n => Number.isInteger(n) && n >= 0) &&
    squid.counts.reduce((sum, n) => sum + n, squid.remaining) === squid.total
}

export function load() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey))
    if (!data) return null
    const { game, stats, options, past, prefs } = data
    if (options.mode === undefined) migrateLegacy(data)
    migrateRules(data)
    if (!prefs || !Array.isArray(past) || !validOptions(options) || options.mode !== game.mode ||
        stats.length !== options.seats || game.players.length !== options.seats ||
        game.players.reduce((n, p) => n + p.stack, game.result ? 0 : game.pot) !== options.startingStack * options.seats) return null
    if (!validProgress(game, options)) return null
    const street = ['preflop','flop','turn','river'].indexOf(game.street)
    if (!Array.isArray(game.history) || !Array.isArray(game.deck) ||
        !Array.isArray(game.burns) || !Array.isArray(game.board) ||
        game.burns.length !== street || game.board.length !== [0,3,4,5][street]) return null
    const cards = [...game.deck, ...game.board, ...game.burns]
    for (const [i, p] of game.players.entries()) {
      if (p.id !== i || p.name !== names[i] || !Array.isArray(p.cards) ||
          p.cards.length !== (p.out ? 0 : 2) || !Number.isInteger(p.stack) || p.stack < 0) return null
      cards.push(...p.cards)
    }
    const seen = new Set(cards)
    if (cards.length !== 52 || DECK.some(c => !seen.has(c))) return null
    legalActions(game)
    restoreBook(data, ended(game) ? standings(game) : null)
    return data
  } catch {
    return null
  }
}
