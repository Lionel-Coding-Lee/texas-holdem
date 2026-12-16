import { actionStrategy } from './bots.js'
import { legalActions } from './engine.js'
import { position, startingClass } from './metrics.js'
import { heroDecisions, replayAt } from './replay.js'

// Use the live coach's seed, including only information available before the
// decision. Reopening a review never consumes randomness from the next hand.
export function coachStrategy(game) {
  let seed = 17
  for (const c of JSON.stringify([game.handNo, game.players[0].cards, game.history])) {
    seed = (Math.imul(31, seed) + c.charCodeAt(0)) >>> 0
  }
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  return actionStrategy(game, 0, 'hard', rng)
}

// History uses "bet" for an opening wager. The engine accepts "raise" for
// both, always with the player's new street total, never the increment.
function command(move, legal) {
  const type = move?.type === 'bet' ? 'raise' : move?.type
  if (type === 'raise' && legal.canRaise && Number.isSafeInteger(move.to) &&
      move.to >= legal.minRaiseTo && move.to <= legal.maxRaiseTo) return { type, to: move.to }
  if ((type === 'call' && legal.canCall) || (type === 'check' && legal.canCheck) ||
      (type === 'fold' && legal.canFold)) return { type }
  throw new RangeError('此时无法采取该行动')
}

const same = (a, b) => a.type === b.type && a.to === b.to
const value = option => option.ev ?? option.points
const percent = n => (n * 100).toFixed(1) + '%'

function actionLabel(d, action) {
  if (action.type === 'fold') return '弃牌'
  if (action.type === 'check') return '过牌'
  if (action.type === 'call') return '跟注 ' + d.callAmount
  if (action.to === d.legal.maxRaiseTo) return '全下至 ' + action.to
  return (d.currentBet ? '加注至 ' : '下注 ') + action.to
}

function explanation(d) {
  if (d.grade === '未覆盖') {
    if (d.model === 'push-fold') return '短筹码推弃模型只比较按有效筹码全下与弃牌。本次选择未覆盖，不评分。'
    return '本次分析未覆盖' + actionLabel(d, d.actual) + ' 这个金额，暂不评分。可选表中金额重试。'
  }
  const best = actionLabel(d, d.best)
  if (d.rankAware) {
    const goal = d.protectLead ? '最后一手，弃牌能锁定第一名。' :
      '最后一圈，考虑名次后优先' + best + '。'
    return goal + (d.model === 'preflop' ? '评分兼顾名次和起手牌表分值。' :
      '评分优先考虑名次。表中保留原始筹码 EV，本次不计入 EV 差。')
  }
  if (d.model === 'push-fold') {
    const depth = Number(d.depth.toFixed(2)) + ' BB'
    const spot = d.equity == null ? '只比较按有效筹码全下和弃牌' :
      '面对全下，估计权益为 ' + percent(d.equity) + '，跟注门槛为 ' + percent(d.odds)
    return '单挑有效筹码 ' + depth + '，' + spot + '。按推弃模型优先' + best + '。'
  }
  const bonus = d.bonus > 0 ? '已计入鱿鱼赏金估算。' : ''
  if (d.model === 'preflop') {
    const pressure = d.raises ? '本轮已有 ' + d.raises + ' 次加注' : '本轮还无人加注'
    return d.position + ' 位拿到 ' + d.starting + '，' + pressure + '。按起手牌表，优先' + best + '。' + bonus
  }
  if (d.model === 'river-solver') {
    const mixed = d.grade === '合理' && d.actualProbability >= 0.05
    return mixed ? '单挑河牌求解中，两种行动的估值接近。可以按建议频率混合使用。'
      : '按双方可能的底牌和可选下注金额估算，' + best + ' 的预期收益最高。'
  }
  if (d.callAmount) {
    const odds = '跟注成本占可争夺底池的 ' + percent(d.odds) + '，估计权益为 ' + percent(d.equity) + '。'
    const context = d.model === 'showdown' ? '跟注后无需再下注' : '考虑对手可能的回应'
    return odds + context + '，优先' + best + '。' + bonus
  }
  const edge = '目前有 ' + d.opponents + ' 名对手，估计权益为 ' + percent(d.equity) + '。'
  return edge + (d.best.type === 'check' ? '可以免费过牌，保留筹码。' : '考虑对手弃牌或跟注的可能，优先' + best + '。') + bonus
}

// Grade only a modeled action at its exact size. A legal off-tree raise has
// no measured frequency or value. It is neither zero EV nor a mistake.
export function gradeAction(decision, move) {
  const actual = command(move, decision.legal)
  const chosen = decision.actions.find(a => same(a.action, actual))
  const best = decision.actions.find(a => same(a.action, decision.best))
  const chart = decision.model === 'preflop'
  const gap = chosen ? Math.max(0, ...decision.actions.map(a => value(a) - value(chosen))) : null
  // At a placement-sensitive decision compare against the preferred action
  // after reweighting. Count only a shortfall in either dimension, not the
  // chip opportunity cost of the preferred action itself (e.g. a title lock).
  const deviation = chosen && decision.rankAware ? Math.max(0,
    best.placement - chosen.placement, (value(best) - value(chosen)) / decision.contestable)
    : gap === null ? null : gap / decision.contestable
  // One point per percentage point of the contestable pot after calling.
  // Chart values already scale with this pot, but are not chip EVs.
  const score = deviation === null ? null : deviation === 0 ? 100 :
    Math.max(0, Math.min(99, Math.round(100 * (1 - deviation))))
  const grade = score === null ? '未覆盖' : score === 100 ? '最佳' : score >= 95 ? '合理' :
    score >= 85 ? '可改进' : '明显偏差'
  const graded = {
    ...decision, actual, score, grade, actualProbability: chosen?.probability ?? null,
    lossBB: chart || gap === null || decision.rankAware ? null : gap / decision.bigBlind,
    chipLossBB: chart || gap === null ? null : gap / decision.bigBlind,
    pointsGap: chart ? gap : null,
  }
  return { ...graded, reason: explanation(graded) }
}

// index is the original zero-based history index, before executing that move.
// Every field sent to the coach comes from the pre-action replay frame.
export function reviewDecision(hand, index) {
  const move = hand.history[index]
  if (!Number.isInteger(index) || move?.player !== 0 ||
      !['fold', 'check', 'call', 'bet', 'raise'].includes(move.type)) {
    throw new RangeError('该记录不是你的自主行动')
  }
  const state = replayAt(hand, index)
  const me = state.players[0]
  const legal = legalActions(state)
  const strategy = coachStrategy(state)
  const { model, equityModel, equity, bonus, terminal, rankAware, readHands, nextStreet, futureCards } = strategy
  const actions = strategy.actions.map(({ ev, ...option }) => ({
    ...option, ev: model === 'preflop' ? null : ev, points: model === 'preflop' ? ev : null,
  }))
  const best = actions.reduce((a, b) => {
    if (rankAware && b.probability !== a.probability) return b.probability > a.probability ? b : a
    return value(b) > value(a) || (value(b) === value(a) && b.probability > a.probability) ? b : a
  })
  // An oversized shove can contain chips we cannot win. Include only our
  // own eligible layers when stating the break-even price and grading.
  const cap = me.committed + legal.callAmount
  const contestable = state.players.reduce((sum, p) => sum + Math.min(p.committed, cap), legal.callAmount)
  return gradeAction({
    handNo: state.handNo, index, street: state.street, bigBlind: state.bigBlind, pot: state.pot,
    currentBet: state.currentBet, callAmount: legal.callAmount, legal,
    cards: me.cards.slice(), board: state.board.slice(), position: position(state), starting: startingClass(state),
    opponents: state.players.filter(p => p.id !== 0 && !p.out && !p.folded).length,
    raises: state.history.filter(a => a.street === state.street && a.type === 'raise').length,
    contestable, odds: legal.callAmount / contestable, bonus, terminal, model, equityModel, equity,
    rankAware, readHands, nextStreet, futureCards, protectLead: !!strategy.protectLead,
    depth: strategy.spot?.depth ?? null, best: best.action, actions,
  }, move)
}

export function reviewHand(hand) {
  return heroDecisions(hand).map(index => reviewDecision(hand, index))
}

function totals(rows) {
  let points = 0, scored = 0, loss = 0, evCount = 0, rankCount = 0
  for (const d of rows) {
    if (d.score !== null) { scored++; points += d.score }
    if (d.score !== null && d.rankAware) rankCount++
    if (d.lossBB !== null) { evCount++; loss += d.lossBB }
  }
  return {
    total: rows.length, scored, score: scored ? Math.round(points / scored) : null,
    uncovered: rows.length - scored, evCount, rankCount, lossBB: evCount ? loss : null,
  }
}

export function reviewSummary(decisions) {
  const byStreet = {}
  for (const street of ['preflop', 'flop', 'turn', 'river']) {
    byStreet[street] = totals(decisions.filter(d => d.street === street))
  }
  const mistakes = decisions.filter(d => d.score !== null && d.score < 95)
    .sort((a, b) => a.score - b.score || a.handNo - b.handNo || a.index - b.index)
  return { ...totals(decisions), byStreet, mistakes }
}
