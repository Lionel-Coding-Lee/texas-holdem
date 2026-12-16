import { defaults, preferences, restoreSession, seatNames, snapshot } from './session.js'
import { replayAt, replayEnd } from './replay.js'
import { makeReads } from './adaptive.js'
import { emptyMetrics } from './metrics.js'
import { replayRules } from './engine.js'

// These checks run on newly parsed JSON, never on the user's live objects.
function check(ok) {
  if (!ok) throw new Error('存档数据无效')
}
const integer = (n, low = 0, high = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= low && n <= high
const date = n => n === null || integer(n, 0, 8640000000000000)
const bool = v => typeof v === 'boolean'
const choices = values => v => values.includes(v)
const mode = choices(['classic', 'squid', 'knockout', 'short', 'bomb', 'double', 'hunter', 'cash'])
const difficulty = choices(['easy', 'normal', 'hard'])
const streets = ['preflop', 'flop', 'turn', 'river']
const positions = ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO']
const grades = ['最佳', '合理', '可改进', '明显偏差', '未覆盖']
const starting = s => typeof s === 'string' && /^(?:([2-9TJQKA])\1|[2-9TJQKA]{2}[so])$/.test(s)
const metricKeys = Object.keys(emptyMetrics())
const maxMoves = 4096

function map(obj) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj))
  return Object.keys(obj)
}
function fields(obj, allowed) {
  const keys = typeof allowed === 'string' ? allowed.split(' ') : allowed
  check(map(obj).every(k => keys.includes(k)))
}
function list(a, max, min = 0) {
  check(Array.isArray(a) && a.length >= min && a.length <= max)
  return a
}
function seats(a, count) {
  list(a, count, count)
  check(a.every(n => integer(n)))
}
function uniqueSeats(a, count) {
  list(a, count)
  check(a.every(id => integer(id, 0, count - 1)) && a.length === new Set(a).size)
}
function same(a, b) {
  if (a === b) return
  check(a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b))
  const keys = Object.keys(a)
  check(keys.length === Object.keys(b).length)
  for (const k of keys) {
    check(Object.hasOwn(b, k))
    same(a[k], b[k])
  }
}

function metrics(entry, minimal = false) {
  const required = ['hands', 'net', 'bb', 'won']
  fields(entry, minimal ? required : metricKeys)
  for (const k of minimal ? required : metricKeys) {
    if (entry[k] === undefined && (k === 'folds' || k === 'foldOpp')) continue
    check(k === 'bb' ? Number.isFinite(entry[k]) : k === 'net' ? Number.isSafeInteger(entry[k]) : integer(entry[k]))
  }
  check(entry.won <= entry.hands)
}

function validateBook(book) {
  fields(book, 'started through table finished career')
  check(date(book.started) && integer(book.through) && bool(book.finished))
  const c = book.career
  fields(c, 'totals matches positions starting trend finished titles')
  check(integer(c.finished) && integer(c.titles, 0, c.finished))
  for (const group of [book.table, c.totals]) {
    for (const row of list(group, 8, 8)) metrics(row)
  }
  for (const key of map(c.positions)) {
    check(positions.includes(key))
    metrics(c.positions[key])
  }
  for (const key of map(c.starting)) {
    check(starting(key))
    metrics(c.starting[key], true)
  }
  check(list(c.trend, 200).every(Number.isFinite))
  for (const m of list(c.matches, 100)) {
    fields(m, 'hands won net bb started mode seats difficulty rank buyIn points')
    check(date(m.started) && integer(m.hands) && integer(m.won, 0, m.hands) &&
      Number.isSafeInteger(m.net) && Number.isFinite(m.bb) && mode(m.mode) && integer(m.seats, 2, 8) &&
      difficulty(m.difficulty) && (m.rank === null || integer(m.rank, 1, m.seats)))
    if (m.buyIn !== undefined) check(integer(m.buyIn, 1))
    if (m.points !== undefined) check(integer(m.points))
  }
}

function move(a) {
  fields(a, 'type to')
  check(['raise', 'call', 'fold', 'check'].includes(a.type) &&
    (a.type === 'raise' ? integer(a.to, 1) : a.to === undefined))
}
function mark(m) {
  check(integer(m.index, 0, maxMoves - 1) && streets.includes(m.street) && starting(m.starting) &&
    (m.score === null || integer(m.score, 0, 100)) &&
    (m.lossBB === null || (Number.isFinite(m.lossBB) && m.lossBB >= 0)))
}
function reports(records, handNo) {
  for (const number of map(records)) {
    check(/^[1-9]\d*$/.test(number) && integer(Number(number), 1, handNo))
    if (records[number] === null) continue
    for (const d of list(records[number], maxMoves)) {
      fields(d, 'handNo index street score lossBB grade actual best starting currentBet callAmount rankAware protectLead')
      mark(d)
      check(d.handNo === Number(number) && grades.includes(d.grade) && integer(d.currentBet) && integer(d.callAmount))
      for (const k of ['rankAware', 'protectLead']) check(d[k] === undefined || bool(d[k]))
      move(d.actual)
      move(d.best)
    }
  }
}

const publicKeys = 'handNo board board2 sharedCount result pot history dealer sb bb bigBlind smallBlind ante orbit orbitLimit mode runTwice straddle straddler bombBB players reads startingPendingDealers'
function handState(hand, archived = true) {
  fields(hand, publicKeys + ' startingSquid startingHunter startingCash')
  const n = list(hand.players, 8, 2).length
  const seat = id => integer(id, 0, n - 1)
  check(mode(hand.mode) && integer(hand.handNo, 1) && integer(hand.orbit, 1, hand.handNo) &&
    integer(hand.orbitLimit, 1, 50) && seat(hand.dealer) && seat(hand.sb) && seat(hand.bb) &&
    integer(hand.smallBlind, 1, 500000) && hand.bigBlind === 2 * hand.smallBlind &&
    integer(hand.ante, 0, hand.bigBlind) && integer(hand.pot))
  if (hand.straddle !== undefined) check(bool(hand.straddle))
  if (hand.runTwice !== undefined) check(bool(hand.runTwice))
  if (hand.bombBB !== undefined) check(integer(hand.bombBB, 1))
  if (hand.sharedCount !== undefined) check([0, 3, 4].includes(hand.sharedCount))
  if (hand.reads !== undefined) same(list(hand.reads, n, n), makeReads(hand.reads))
  if (hand.startingPendingDealers !== undefined) uniqueSeats(hand.startingPendingDealers, n)
  if (hand.mode === 'squid') {
    const q = hand.startingSquid
    fields(q, 'total remaining round bounty unit counts')
    seats(q.counts, n)
    check(integer(q.total, 1, n - 1) && integer(q.remaining, 1, q.total) &&
      q.counts.reduce((sum, k) => sum + k, q.remaining) === q.total &&
      integer(q.round, 1) && integer(q.unit, 1) && [1, 2, 5].includes(q.bounty))
  } else check(hand.startingSquid == null)
  if (hand.mode === 'hunter') {
    fields(hand.startingHunter, 'points')
    seats(hand.startingHunter.points, n)
  } else check(hand.startingHunter === undefined)
  if (hand.mode === 'cash') {
    fields(hand.startingCash, 'buyIns')
    seats(hand.startingCash.buyIns, n)
  } else check(hand.startingCash === undefined)
  for (const [i, p] of hand.players.entries()) {
    fields(p, 'id name out folded committed startingStack cards')
    check(p.id === i && p.name === seatNames[i] && bool(p.out) && bool(p.folded) &&
      integer(p.committed) && integer(p.startingStack) && p.out === (p.startingStack === 0))
    list(p.cards, 2)
  }
  const occupied = hand.players.filter(p => !p.out).map(p => p.id)
  const next = id => occupied.find(i => i > id) ?? occupied[0]
  check(hand.sb === (occupied.length === 2 ? hand.dealer : next(hand.dealer)) && hand.bb === next(hand.sb))
  list(hand.history, maxMoves, 1)
  check(!archived || hand.result)
  if (!archived) check(hand.history.length >= replayRules.forcedPosts(replayAt(hand, 0)).length)
  // Rebuild the entire betting line. This checks dynamic actions and all
  // rendered fields in histories, showdown hands, side pots and awards.
  const state = replayAt(hand, replayEnd(hand))
  for (const key of ['history', 'board', 'result', 'pot']) same(hand[key], state[key])
  same(hand.board2 ?? null, state.board2)
  same(hand.sharedCount ?? 0, state.sharedCount)
  same(hand.straddler ?? null, state.straddler)
  for (const p of hand.players) {
    const q = state.players[p.id]
    check(p.folded === q.folded && p.committed === q.committed)
    if (archived) same(p.cards, q.cards)
  }
  return state
}

function validateGame(g) {
  fields(g, publicKeys + ' actor burns deck street currentBet minRaise pendingDealers eliminations squid hunter cash')
  if (g.reads !== undefined) same(list(g.reads, g.players.length, g.players.length), makeReads(g.reads))
  for (const entry of g.eliminations) if (entry !== null) fields(entry, 'handNo stack')
  if (g.cash) {
    fields(g.cash, 'history buyIns closed')
    for (const e of g.cash.history) fields(e, 'handNo player amount')
  }
  const publicHand = snapshot(g)
  const state = handState(publicHand, false)
  for (const key of ['actor', 'street', 'currentBet', 'minRaise', 'squid', 'hunter']) same(g[key], state[key])
  for (const p of g.players) {
    const expected = state.players[p.id]
    // Active and mucked pockets stay private during replay. validDeck has
    // already checked the actual 36/52 physical cards and all burns.
    same(p, { ...expected, cards: p.cards })
  }
  return publicHand
}

export function validateSession(data) {
  fields(data, 'game options prefs past book drills stats reports legacy')
  if (data.legacy !== undefined) check(bool(data.legacy))
  fields(data.options, Object.keys(defaults))
  fields(data.prefs, [...Object.keys(preferences), 'heroAvatar', 'felt', 'back'])
  const { prefs, options } = data
  check(difficulty(options.difficulty) && bool(options.escalating) && ['slow', 'normal', 'fast'].includes(prefs.speed))
  for (const key of ['sound', 'fourColor', 'hud']) check(prefs[key] === undefined || bool(prefs[key]))
  if (prefs.heroAvatar !== undefined) check(integer(prefs.heroAvatar, 0, 7))
  if (prefs.felt !== undefined) check(['auto', 'jade', 'wine', 'blue'].includes(prefs.felt))
  if (prefs.back !== undefined) check(['blue', 'wine', 'black'].includes(prefs.back))
  if (data.book !== undefined) validateBook(data.book)
  list(data.past, 400)
  for (const row of list(data.stats, 8, 2)) {
    fields(row, 'played won biggest')
    check(integer(row.played) && integer(row.won, 0, row.played) && integer(row.biggest))
  }
  const restored = restoreSession(data)
  check(restored)
  let following = validateGame(data.game)
  let expected = data.game.handNo - 1
  for (const hand of data.past) {
    check(hand.handNo === expected-- && hand.mode === options.mode && hand.players.length === options.seats)
    const frame = handState(hand)
    check(frame.players.every((p, i) => p.stack === following.players[i].startingStack))
    following = hand
  }
  if (data.reports !== undefined) reports(data.reports, data.game.handNo)
  if (data.drills !== undefined) {
    for (const d of list(data.drills, 32)) {
      fields(d, 'hand started marks')
      check(date(d.started))
      handState(d.hand)
      for (const m of list(d.marks, maxMoves, 1)) {
        fields(m, 'index score street lossBB starting')
        mark(m)
        const event = d.hand.history[m.index]
        check(event?.player === 0 && ['raise', 'bet', 'fold', 'call', 'check'].includes(event.type) && event.street === m.street)
      }
    }
  }
  return restored
}

// Training is optional and its implementation is not a runtime dependency.
const presetIds = new Set(('custom early-ace button-ace small-blind big-blind short-push short-call flush-draw ' +
  'multi-pair multi-set turn-open odds-small odds-large river-catch river-blocker thin-value river-nuts').split(' '))
export function validateTraining(data) {
  if (data === null) return null
  const keys = ['attempts', 'scored', 'correct', 'scoreSum']
  function counts(row) {
    check(keys.every(k => integer(row[k])) && row.correct <= row.scored && row.scored <= row.attempts &&
      row.scoreSum >= 95 * row.correct && row.scoreSum <= row.scored * 100)
  }
  fields(data, [...keys, 'byId', 'byStreet'])
  counts(data)
  for (const group of ['byId', 'byStreet']) {
    const sums = [0, 0, 0, 0]
    for (const key of map(data[group])) {
      check(group === 'byId' ? presetIds.has(key) : streets.includes(key))
      const row = data[group][key]
      fields(row, keys)
      counts(row)
      keys.forEach((k, i) => { sums[i] += row[k] })
    }
    check(keys.every((k, i) => sums[i] === data[k]))
  }
  return data
}
