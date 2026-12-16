import { createGame, legalActions, act, advance, nextHand } from './engine.js'
import { chooseAction } from './bots.js'
import { DECK } from './evaluator.js'
import { initSquid, awardSquid, prepareSquid } from './squid.js'

export const ORBIT_LIMIT = 10
export const defaults = {
  seats: 8, difficulty: 'normal', startingStack: 2000, escalating: false,
  mode: 'classic', bounty: 1,
}
export const preferences = { speed: 'normal', sound: true, fourColor: false }
const names = ['你', '洛奇', '阿奇', '泰格', '米娅', '大熊', '雷欧', '小鹿']
const levels = [10, 15, 25, 40, 60, 100, 150, 250, 400, 600, 1000, 1500, 2000, 3000, 5000]
const storageKey = 'holdem.single.v1'
const limited = game => game.mode === 'classic' || game.mode === 'squid'
const seatedIds = game => game.players.filter(p => !p.out).map(p => p.id)
function validOptions({ seats, mode, bounty }) {
  return Number.isInteger(seats) && seats >= 2 && seats <= names.length &&
    ['classic', 'squid', 'knockout'].includes(mode) && [1, 2, 5].includes(bounty)
}

export function newSession(settings = {}, prefs = preferences) {
  const options = { ...defaults, ...settings }
  if (!validOptions(options)) throw new RangeError('无效的牌局设置')
  const { seats, startingStack } = options
  const game = createGame({
    names: names.slice(0, seats), startingStack, dealer: Math.max(seats - 3, 0),
  })
  game.mode = options.mode
  game.orbit = 1
  game.pendingDealers = seatedIds(game).filter(id => id !== game.dealer)
  game.eliminations = game.players.map(() => null)
  if (game.mode === 'squid') initSquid(game, options.bounty)
  return {
    game, options, prefs: { ...preferences, ...prefs }, past: [],
    stats: names.slice(0, seats).map(() => ({ played: 0, won: 0, biggest: 0 })),
  }
}

export function ended(game) {
  if (!game.result) return false
  if (game.players.filter(p => p.stack > 0).length < 2) return true
  if (!limited(game)) return !game.players[0].stack
  return game.orbit >= ORBIT_LIMIT && !game.pendingDealers.length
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

export function snapshot(game) {
  const { players, handNo, board, result, pot, history, dealer, bigBlind, smallBlind } = game
  return {
    handNo, board, result, pot, history, dealer, bigBlind, smallBlind,
    orbit: game.orbit, mode: game.mode,
    players: players.map(({ id, cards, name, out, folded, committed }) => ({
      id, name, out, folded, committed,
      cards: id === 0 || (revealed(game) && !folded) ? cards : [],
    })),
  }
}

export function startNext(session) {
  const { game, options, past } = session
  if (!game.result || ended(game)) return false
  past.unshift(snapshot(game))
  if (past.length > (limited(game) ? 80 : 40)) past.pop()
  if (options.escalating) {
    game.smallBlind = levels[Math.min(Math.floor(game.handNo / 8), levels.length - 1)]
    game.bigBlind = game.smallBlind * 2
  }
  nextHand(game)
  prepareSquid(game)
  // The button can repeat after a blind busts. Count each surviving seat once
  // from the first actual dealer, rather than counting hands or seat-zero wraps.
  if (!game.pendingDealers.length) {
    game.orbit++
    game.pendingDealers = seatedIds(game)
  }
  game.pendingDealers = game.pendingDealers.filter(id => id !== game.dealer)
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
      const net = game.result.payouts[p.id] - p.committed + (game.result.squid?.delta[p.id] ?? 0)
      if (p.stack === 0) game.eliminations[p.id] = { handNo: game.handNo, stack: p.stack - net }
      entry.played++
      if (game.result.winners.includes(p.id)) entry.won++
      entry.biggest = Math.max(entry.biggest, net)
    }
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

function validProgress(game, options) {
  const { players, handNo, eliminations, pendingDealers, orbit, squid } = game
  if (!Number.isInteger(handNo) || handNo < 1 || !Number.isInteger(orbit) || orbit < 1 ||
      (limited(game) && orbit > ORBIT_LIMIT)) return false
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
    return data
  } catch {
    return null
  }
}
