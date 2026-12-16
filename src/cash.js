// Buy-ins move chips onto the table only between hands. They do not count
// as betting decisions, pot winnings or profit in the lifetime record.
export function initCash(game, buyIns) {
  if (buyIns?.length !== game.players.length || !Array.isArray(buyIns) ||
      !buyIns.every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError('买入记录有误')
  game.cash = { buyIns: buyIns.slice(), closed: false, history: [] }
}

export function replenished(hand, id) {
  return hand.result?.rebuys?.find(e => e.player === id)?.amount ?? 0
}

export function startingCash(game) {
  return { buyIns: game.cash.buyIns.map((n, id) => n - replenished(game, id)) }
}

function credit(game, player, amount) {
  const event = { handNo: game.handNo, player, amount }
  game.players[player].stack += amount
  game.cash.buyIns[player] += amount
  game.cash.history.push(event)
  game.result.rebuys.push(event)
}

export function topUp({ game, options }, id) {
  if (!game.cash || game.cash.closed || !game.result) return false
  const { stack } = game.players[id]
  if (stack >= options.startingStack || (id !== 0 && stack !== 0)) return false
  credit(game, id, options.startingStack - stack)
  return true
}

// A replay starts with the cumulative opening buy-ins, then shows only the
// top-ups associated with this hand, after all original payouts are known.
export function settleCash(state, hand) {
  state.result.rebuys = []
  const seen = new Set()
  for (const { handNo, player, amount } of hand.result.rebuys) {
    if (handNo !== state.handNo || !Number.isInteger(player) || !state.players[player] ||
        seen.has(player) || !Number.isSafeInteger(amount) || amount <= 0 ||
        (player !== 0 && state.players[player].stack !== 0)) throw new RangeError('补充买入记录有误')
    seen.add(player)
    credit(state, player, amount)
  }
  if (hand.result.cashOut) state.cash.closed = state.result.cashOut = true
}

export function validCash(game, options) {
  const { cash, players, result, pot, handNo } = game
  const { startingStack, seats } = options
  const total = players.reduce((sum, p) => sum + p.stack, result ? 0 : pot)
  if (game.mode !== 'cash') return !cash && total === startingStack * seats
  if (!cash || typeof cash.closed !== 'boolean' || cash.closed !== !!result?.cashOut ||
      !Array.isArray(cash.buyIns) || cash.buyIns.length !== seats ||
      !Array.isArray(cash.history) || (result && !Array.isArray(result.rebuys)) ||
      players.some(p => p.out)) return false

  // The buy-in ledger outlives the bounded replay list. Reconstruct totals
  // from it, verifying one top-up per seat per hand and valid bot rebuys.
  const totals = players.map(() => startingStack)
  const last = players.map(() => 0)
  let previous = 0, current = 0
  for (const event of cash.history) {
    const { handNo: hand, player, amount } = event
    if (!Number.isSafeInteger(hand) || hand < previous || hand > handNo ||
        !Number.isInteger(player) || !players[player] || hand <= last[player] ||
        !Number.isSafeInteger(amount) || amount <= 0 || amount > startingStack ||
        (player !== 0 && amount !== startingStack)) return false
    if (hand === handNo) {
      const row = result?.rebuys[current++]
      if (!row || row.handNo !== hand || row.player !== player || row.amount !== amount ||
          players[player].stack !== startingStack) return false
    }
    totals[player] += amount
    last[player] = previous = hand
  }
  return current === (result?.rebuys.length ?? 0) && Number.isSafeInteger(total) &&
    totals.every((n, id) => cash.buyIns[id] === n) && totals.reduce((a, b) => a + b, 0) === total
}
