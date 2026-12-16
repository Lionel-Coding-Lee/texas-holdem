import { DECK, evaluate } from './evaluator.js'

const STREETS = ['preflop', 'flop', 'turn', 'river']
const inHand = p => !p.out && !p.folded
const canAct = p => inHand(p) && !p.allIn
const seated = p => !p.out
const seatId = p => p.id

function findSeat(players, from, predicate, direction = 1) {
  const n = players.length
  for (let i = 1; i <= n; i++) {
    const id = (from + n + i * direction) % n
    if (predicate(players[id])) return id
  }
  return null
}

function shuffledDeck(rng) {
  const deck = DECK.slice()
  for (let i = deck.length - 1; i > 0; i--) {
    const sample = rng()
    if (!(sample >= 0 && sample < 1)) throw new RangeError('随机数超出范围')
    const j = Math.floor(sample * (i + 1))
    const tmp = deck[i]
    deck[i] = deck[j]
    deck[j] = tmp
  }
  return deck
}

export function createGame({
  names = ['你', '林', '乔', '安', '晴', '齐'],
  startingStack = 2000,
  smallBlind = 10,
  bigBlind = smallBlind * 2,
  ante = 0,
  dealer = 0,
  stacks = names.map(() => startingStack),
} = {}, rng = Math.random) {
  if (names.length < 2 || names.length > 9 || stacks.length !== names.length) {
    throw new RangeError('需要 2 至 9 个座位和对应的筹码')
  }
  if (!Number.isInteger(dealer) || dealer < 0 || dealer >= names.length) {
    throw new RangeError('无效的庄家座位')
  }
  if (!stacks.every(n => Number.isSafeInteger(n) && n >= 0)
      || !Number.isSafeInteger(stacks.reduce((sum, n) => sum + n, 0))) {
    throw new RangeError('筹码数必须是非负整数')
  }
  const players = names.map((name, id) => ({ id, name, stack: stacks[id] }))
  return startHand({ players, dealer, smallBlind, bigBlind, ante, handNo: 0 }, rng)
}

export function nextHand(state, rng = Math.random) {
  if (!state.result) throw new Error('请先结算本手')
  return startHand(state, rng)
}

function startHand(state, rng) {
  const { smallBlind, bigBlind, ante = 0 } = state
  if (!Number.isSafeInteger(smallBlind) || !Number.isSafeInteger(bigBlind)
      || smallBlind <= 0 || bigBlind < smallBlind) {
    throw new RangeError('盲注须为正整数且大盲不小于小盲')
  }
  if (!Number.isSafeInteger(ante) || ante < 0 || ante > bigBlind) {
    throw new RangeError('前注须为零至大盲之间的整数')
  }
  const players = state.players.map(({ id, name, stack }) => ({
    id, name, stack, out: stack === 0, cards: [],
    folded: false, allIn: false, bet: 0, committed: 0,
    lastAction: null, lastFaced: null,
  }))
  const count = players.filter(seated).length
  if (count < 2) throw new Error('剩余玩家不足两人')
  let dealer, sb, bb
  if (!state.handNo) {
    dealer = findSeat(players, state.dealer - 1, seated)
    sb = count === 2 ? dealer : findSeat(players, dealer, seated)
    bb = findSeat(players, sb, seated)
  } else {
    // Move the big blind first, including when the field shrinks to heads-up.
    bb = findSeat(players, state.bb, seated)
    sb = findSeat(players, bb, seated, -1)
    dealer = count === 2 ? sb : findSeat(players, sb, seated, -1)
  }
  const deck = shuffledDeck(rng)
  let recipient = dealer
  for (let i = 0; i < count * 2; i++) {
    recipient = findSeat(players, recipient, seated)
    players[recipient].cards.push(deck.pop())
  }
  Object.assign(state, {
    players, deck, dealer, sb, bb, ante, handNo: state.handNo + 1,
    street: STREETS[0], actor: null, board: [], burns: [],
    currentBet: bigBlind, minRaise: bigBlind, pot: 0, history: [], result: null,
  })
  if (ante) {
    for (const p of players) {
      if (!p.out) contribute(state, p, 'ante', Math.min(p.stack, ante))
    }
  }
  if (players[sb].stack) contribute(state, players[sb], 'sb', Math.min(players[sb].stack, smallBlind))
  if (players[bb].stack) contribute(state, players[bb], 'bb', Math.min(players[bb].stack, bigBlind))
  selectActor(state, bb)
  return state
}

function contribute(state, p, type, amount) {
  p.stack -= amount
  // Antes count toward pot eligibility but never toward a preflop call.
  if (type !== 'ante') p.bet += amount
  p.committed += amount
  state.pot += amount
  p.allIn = p.stack === 0
  const action = {
    street: state.street, type, player: p.id, amount, to: p.bet, allIn: p.allIn,
  }
  if (type !== 'ante' || p.allIn) p.lastAction = action
  state.history.push(action)
}

function selectActor(state, from) {
  const { players } = state
  const active = players.filter(canAct)
  if (active.length < 2) {
    // A lone player with chips may owe an all-in, but cannot bet into an
    // uncontested side pot. A short BB need only be matched for its real size.
    state.currentBet = Math.max(...players.filter(inHand).map(p => p.bet))
    state.actor = active.length && active[0].bet < state.currentBet ? active[0].id : null
    return
  }
  state.actor = findSeat(players, from, p =>
    canAct(p) && (p.lastFaced === null || p.bet < state.currentBet))
}

export function legalActions(state) {
  const { actor, currentBet, minRaise, players } = state
  if (actor === null) return null
  const p = players[actor]
  const callAmount = Math.min(currentBet - p.bet, p.stack)
  const max = p.stack + p.bet
  // Several short all-ins can cumulatively reopen action for one player but
  // not for another who called more recently.
  const reopened = p.lastFaced === null || currentBet - p.lastFaced >= minRaise
  const canRaise = reopened && max > currentBet && players.some(q => q !== p && canAct(q))
  return {
    canFold: callAmount > 0, canCheck: callAmount === 0, canCall: callAmount > 0,
    canRaise, callAmount,
    minRaiseTo: canRaise ? Math.min(currentBet + minRaise, max) : null,
    maxRaiseTo: canRaise ? max : null,
  }
}

export function act(state, { type, to }) {
  const legal = legalActions(state)
  if (!legal) throw new Error('当前无人需要行动')
  const p = state.players[state.actor]
  let amount = 0
  switch (type) {
    case 'fold':
      if (!legal.canFold) throw new Error('无需弃牌，可以过牌')
      p.folded = true
      break
    case 'check':
      if (!legal.canCheck) throw new Error('已有下注，无法过牌')
      break
    case 'call':
      if (!legal.canCall) throw new Error('当前无需跟注')
      amount = legal.callAmount
      break
    case 'raise':
      if (!legal.canRaise || !Number.isSafeInteger(to)
          || to < legal.minRaiseTo || to > legal.maxRaiseTo) {
        throw new RangeError('加注金额不合法')
      }
      if (state.currentBet === 0) type = 'bet'
      amount = to - p.bet
      state.minRaise = Math.max(state.minRaise, to - state.currentBet)
      state.currentBet = to
      break
    default:
      throw new Error('无效的行动')
  }
  contribute(state, p, type, amount)
  p.lastFaced = state.currentBet
  selectActor(state, p.id)
  return state
}

export function advance(state) {
  if (state.result || state.actor !== null) throw new Error('当前无法推进牌局')
  if (state.players.filter(inHand).length === 1 || state.street === 'river') {
    settle(state)
    return state
  }
  state.street = STREETS[STREETS.indexOf(state.street) + 1]
  state.burns.push(state.deck.pop())
  const cards = []
  const count = state.street === 'flop' ? 3 : 1
  for (let i = 0; i < count; i++) cards.push(state.deck.pop())
  state.board.push(...cards)
  state.history.push({ street: state.street, type: 'deal', cards })
  state.currentBet = 0
  state.minRaise = state.bigBlind
  for (const p of state.players) {
    p.bet = 0
    p.lastAction = null
    p.lastFaced = null
  }
  selectActor(state, state.dealer)
  return state
}

// Split at commitment levels, but do not make extra pots for players who
// folded. Splitting those separately could award the same odd chip twice.
function buildPots(players, refunds) {
  const levels = [...new Set(players.map(p => p.committed))].sort((a, b) => a - b)
  const pots = []
  let previous = 0
  for (const level of levels) {
    if (!level) continue
    const contributors = players.filter(p => p.committed >= level)
    const amount = (level - previous) * contributors.length
    previous = level
    if (contributors.length === 1) {
      refunds[contributors[0].id] = amount
      break
    }
    const eligible = contributors.filter(inHand).map(seatId)
    const last = pots[pots.length - 1]
    // Eligible sets can only shrink as the commitment level increases.
    if (last && last.eligible.length === eligible.length) last.amount += amount
    else pots.push({ amount, eligible, winners: [] })
  }
  return pots
}

function settle(state) {
  const { players, board, dealer } = state
  const showdown = players.filter(inHand).length > 1
  const hands = players.map(p => showdown && inHand(p) ? evaluate([...p.cards, ...board]) : null)
  const refunds = players.map(() => 0)
  const pots = buildPots(players, refunds)
  const payouts = refunds.slice()
  const distance = id => (id - dealer - 1 + players.length) % players.length
  for (const pot of pots) {
    const value = id => showdown ? hands[id].score : 0
    const high = Math.max(...pot.eligible.map(value))
    pot.winners = pot.eligible.filter(id => value(id) === high)
      .sort((a, b) => distance(a) - distance(b))
    const share = Math.floor(pot.amount / pot.winners.length)
    const extra = pot.amount % pot.winners.length
    pot.winners.forEach((id, i) => { payouts[id] += share + Number(i < extra) })
  }
  for (const p of players) p.stack += payouts[p.id]
  const winners = [...new Set(pots.flatMap(pot => pot.winners))]
  const busted = players.filter(p => !p.out && p.stack === 0).map(seatId)
  state.result = { showdown, winners, payouts, refunds, hands, pots, busted }
}
