import { act, legalActions } from './engine.js'
import { DECK } from './evaluator.js'
import { position, startingClass } from './metrics.js'
import { coachStrategy, gradeAction } from './review.js'

const streets = { preflop: 0, flop: 3, turn: 4, river: 5 }
const names = { preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌' }
const list = text => text ? text.split(' ') : []

function preset(id, title, topic, cards, board, position, seats, stack, pot, facing, description, lesson) {
  const street = Object.keys(streets).find(k => streets[k] === list(board).length)
  return Object.freeze({ id, title, topic, street, cards: Object.freeze(list(cards)), board: Object.freeze(list(board)),
    position, seats, stack, pot, facing, bigBlind: 20, description, lesson })
}

export const trainingPresets = Object.freeze([
  preset('early-ace', '前位的弱踢脚', '位置', 'Ah 9c', '', 'UTG', 8, 2000, 30, 0,
    '八人桌第一个行动，后面还有七人。A 高牌值得入池吗？',
    '后位可能拿着更强的 A，同样击中顶对时，踢脚往往决定底池归属。'),
  preset('button-ace', '同一手牌移到庄位', '位置', 'Ah 9c', '', 'BTN', 8, 2000, 30, 0,
    '前面都弃牌，只剩两位盲注玩家。对比同样的 A9o 在前位时的选择。',
    '庄位后面只剩两个盲位，翻牌后又能最后行动，开池范围通常可以更宽。'),
  preset('small-blind', '小盲面对庄家开池', '盲位防守', 'Ac Qc', '', 'SB', 6, 1800, 30, 50,
    '庄家加注至 50，大盲仍未表态。跟注和再加注各会留下怎样的局面？',
    '小盲翻牌后先行动。再加注既能争取直接拿下底池，也能提高大盲跟入的成本。'),
  preset('big-blind', '大盲已有投入', '盲位防守', '8d 7d', '', 'BB', 6, 1400, 30, 60,
    '小盲加注至 60。先算清自己还要补多少，再考虑同花连张的潜力。',
    '已缴的大盲不需要再付一次。只用新增的跟注额计算价格。'),
  preset('short-push', '九个大盲的庄位', '短筹码', 'Qh 9h', '', 'BTN', 2, 180, 30, 0,
    '单挑剩九个大盲。在推弃模型中，如何利用先行动的机会？',
    '推牌既可能让对手弃牌，也可能进入摊牌。推弃分析没有覆盖小额开池或平跟。'),
  preset('short-call', '大盲面对短码全下', '短筹码', 'Ks 7d', '', 'BB', 2, 200, 30, 200,
    '对手在庄位直接全下。只剩跟注或弃牌，你需要多少权益？',
    '跟注没有让对手弃牌的机会，判断重点是自己的牌对其推牌范围有多少权益。'),
  preset('flush-draw', '坚果同花听牌', '听牌', 'As 5s', 'Ks 8s 2d', 'BTN', 2, 1500, 180, 90,
    '翻牌面对半池下注。考虑尚未出现的黑桃、两张后续牌和可能的再下注。',
    '还有九张黑桃可以完成同花。当前跟注并不保证免费看完两张牌。'),
  preset('multi-pair', '四人底池的中对', '多人底池', 'Qh Jd', 'Ks Jh 7s', 'BB', 4, 1400, 320, 160,
    '小盲领打，身后两位玩家还没行动。中对在这里有多大价值？',
    '身后仍可能加注。多人底池中，只比较自己与下注者的牌力容易高估中对。'),
  preset('multi-set', '湿润牌面的暗三条', '多人底池', '7s 7h', '9d 7d 5c', 'BTN', 3, 1200, 240, 120,
    '小盲过牌，大盲下注。桌面同时有顺子和同花的可能，如何决定尺度？',
    '强成牌可以向听牌收取费用，也要考虑已成顺子，以及后面改变牌力的公共牌。'),
  preset('turn-open', '转牌的两头顺', '听牌', '8s 7d', '6h 9c Qs 2d', 'BTN', 2, 980, 400, 280,
    '只剩一张河牌。考虑哪些牌能完成顺子，以及跟注后还剩多少筹码。',
    '四张 5 和四张 T 能完成顺子。直接命中率与摊牌权益不同，现有对子和未来行动也会影响价值。'),
  preset('odds-small', '最后一张牌的价格', '底池赔率', 'Jd 4d', 'Kd 8d 7c 2h', 'BTN', 2, 100, 600, 100,
    '对手用余下的 100 全下。面对这次投入，先算保本所需的底池份额。',
    '跟注后底池为 800，需投入 100。没有后续下注，保本权益为 12.5%。'),
  preset('odds-large', '同一听牌面对大额全下', '底池赔率', 'Jd 4d', 'Kd 8d 7c 2h', 'BTN', 2, 900, 600, 900,
    '保持底牌和转牌不变，把对手的全下改成 900。比较两种价格。',
    '跟注后底池为 2400，保本权益上升到 37.5%。还有多少张牌能帮你赢下底池？'),
  preset('river-catch', '河牌的第二对', '诈唬捕捉', 'Qc Jc', 'Ks Jh 8s 4d 2h', 'BTN', 2, 1200, 560, 420,
    '黑桃听牌没有完成。面对四分之三池下注，这手牌能击败哪些下注？',
    '先列出会下注的强牌，再数可能错过的听牌。只看到一类未完成听牌，不能断定对手在诈唬。'),
  preset('river-blocker', '错失听牌的阻断效应', '诈唬捕捉', 'As 9d', 'Kh 9s 6s 4c 2h', 'BTN', 2, 800, 800, 800,
    '河牌面对满池全下。手里的黑桃 A 会改变对手可能拥有的组合吗？',
    '你握有黑桃 A，对手便少了一批可能错过的坚果同花听牌。再把估计权益与跟注门槛比较。'),
  preset('thin-value', '庄位的薄价值', '价值下注', 'Ac Jh', 'Jd 8c 5s 3h 2d', 'BTN', 2, 1000, 480, 0,
    '河牌对手过牌。哪些更差的牌可能付费，哪些更好的牌会继续？',
    '河牌下注后没有下一张牌。价值下注要考虑较弱的牌是否愿意跟注。'),
  preset('river-nuts', '最后一次取价值', '价值下注', 'As Ts', 'Ks Qs Js 7h 3c', 'BTN', 2, 1000, 360, 0,
    '对手已经过牌。比较不同下注金额与对手继续跟注的可能性。',
    '你持有皇家同花顺，过牌会直接结束这手。重点是选择能从较弱牌获得更多筹码的下注金额。'),
])
export const trainingTopics = Object.freeze([...new Set(trainingPresets.map(p => p.topic))])
const byId = new Map(trainingPresets.map(p => [p.id, p]))

export function nextTraining({ street, topic, ids, exclude } = {}, rng = Math.random) {
  const pool = trainingPresets.filter(p => (!street || street === 'all' || p.street === street) &&
    (!topic || topic === 'all' || p.topic === topic) && (!ids || ids.includes(p.id)))
  if (!pool.length) return null
  const visited = Array.isArray(exclude) ? exclude : [exclude]
  const unseen = pool.filter(p => !visited.includes(p.id))
  const choices = unseen.length ? unseen : pool.length > 1 ?
    pool.filter(p => p.id !== visited[visited.length - 1]) : pool
  return choices[Math.floor(rng() * choices.length)] ?? null
}

function requireInput(ok, message) {
  if (!ok) throw new RangeError(message)
}

export function trainingPositions(seats) {
  requireInput(Number.isInteger(seats) && seats >= 2 && seats <= 8, '请选择 2 至 8 名牌手')
  const players = Array.from({ length: seats }, (_, id) => ({ id }))
  return players.map(p => position({ players, dealer: 0 }, p.id))
}

function parseCards(input) {
  let source = input
  if (typeof input === 'string') {
    const text = input.replace(/[\s,，]/g, '')
    source = text.match(/(?:10|[2-9TJQKA])[shdc♠♥♦♣]/gi) ?? []
    requireInput(source.join('') === text, '请使用标准牌面，例如 As、Td 或 10♥')
  }
  requireInput(Array.isArray(source), '请先选择牌面')
  return Array.from(source, raw => {
    requireInput(typeof raw === 'string', '牌面格式有误')
    const c = raw.trim().replace(/^10/, 'T')
    const suit = ({ '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' })[c[1]] ?? c[1]?.toLowerCase()
    const card = c[0]?.toUpperCase() + suit
    requireInput(c.length === 2 && DECK.includes(card), '请使用标准牌面，例如 As、Td 或 10♥')
    return card
  })
}

function validate(config) {
  const { seats, position, stack, bigBlind = 20, facing = 0 } = config
  const labels = trainingPositions(seats)
  const index = labels.indexOf(seats === 2 && position === 'SB' ? 'BTN' : position)
  requireInput(index >= 0, '所选位置与人数不匹配')
  const cards = parseCards(config.cards), board = parseCards(config.board ?? [])
  requireInput(cards.length === 2, '需要两张底牌')
  const street = config.street ?? Object.keys(streets).find(s => streets[s] === board.length)
  requireInput(Object.hasOwn(streets, street) && board.length === streets[street],
    '翻前、翻牌、转牌、河牌分别需要 0、3、4、5 张公共牌')
  requireInput(new Set([...cards, ...board]).size === cards.length + board.length, '底牌和公共牌不能重复')
  const pre = street === 'preflop'
  const smallBlind = Math.floor(bigBlind / 2)
  const minimum = pre ? smallBlind + bigBlind : seats * bigBlind
  const pot = config.pot ?? minimum
  const amount = n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000
  requireInput(amount(bigBlind) && bigBlind >= 2, '大盲须为至少 2 的整数')
  requireInput(amount(stack) && stack > (pre ? bigBlind : 0),
    pre ? '翻前有效筹码须多于一个大盲' : '有效筹码须为正整数')
  requireInput(amount(pot) && pot >= minimum, '本轮起始底池至少需要 ' + minimum + ' 筹码')
  requireInput(amount(facing) && facing <= stack, '面对下注须为零至有效筹码之间的整数')
  requireInput(!facing || (pre ? facing > bigBlind : facing > 0) &&
    (facing === stack || facing >= bigBlind * (pre ? 2 : 1)), pre ?
    '翻前请输入 0，或至少两个大盲的加注额，短码全下除外' : '下注额不能小于一个大盲，短码全下除外')
  if (pre && seats === 2 && stack <= 12 * bigBlind) {
    requireInput(pot - minimum <= 2 * bigBlind, '短筹码单挑翻前模型的额外底钱最多为两个大盲')
  }
  return { seats, cards, board, street, stack, bigBlind, smallBlind, pot, facing, dealer: (seats - index) % seats }
}

// Build the public decision only. Prior-street chips are represented by
// opening balances, never by guessed hands or an invented opponent range.
export function trainingState(config) {
  const { seats, cards, board, street, stack, bigBlind, smallBlind, pot, facing, dealer } = validate(config)
  const pre = street === 'preflop'
  const sb = seats === 2 ? dealer : (dealer + 1) % seats
  const bb = (sb + 1) % seats
  const carried = pre ? pot - smallBlind - bigBlind : pot
  const players = Array.from({ length: seats }, (_, id) => ({
    id, name: id ? '对手 ' + id : '你', cards: id ? [] : cards, out: false, folded: false, allIn: false,
    stack, bet: 0, committed: Math.floor(carried / seats) + Number(id < carried % seats),
    lastAction: null, lastFaced: null,
  }))
  const game = {
    players, handNo: 1, dealer, sb, bb, smallBlind, bigBlind, street, pot, board,
    ante: pre ? carried / seats : 0, actor: ((pre ? bb : dealer) + 1) % seats,
    currentBet: pre ? bigBlind : 0, minRaise: bigBlind, result: null, history: [],
  }
  if (pre) {
    for (const [player, type, amount] of [[sb, 'sb', smallBlind], [bb, 'bb', bigBlind]]) {
      const p = players[player]
      p.stack -= amount
      p.committed += amount
      p.bet = amount
      p.lastAction = { player, type, street, amount, to: amount, allIn: false }
      game.history.push(p.lastAction)
    }
  } else {
    game.history.push({ type: 'deal', street: 'flop', cards: board.slice(0, 3) })
    if (board.length > 3) game.history.push({ type: 'deal', street: 'turn', cards: [board[3]] })
    if (board.length > 4) game.history.push({ type: 'deal', street: 'river', cards: [board[4]] })
  }
  // The previous seat makes the wager. If we were first to act, we must
  // already have checked (or limped preflop) to face that wager.
  if (facing && game.actor === 0) act(game, { type: pre ? 'call' : 'check' })
  while (game.actor !== 0) {
    requireInput(game.actor !== null, '该局面已结束，无法继续决策')
    const last = game.actor === seats - 1
    if (last && facing) act(game, { type: 'raise', to: facing })
    else if (pre) act(game, { type: last && bb === 0 ? 'call' : 'fold' })
    else act(game, { type: 'check' })
  }
  return game
}

export function trainingDecision(config) {
  const g = trainingState(config)
  const strategy = coachStrategy(g)
  const legal = legalActions(g)
  const chart = strategy.model === 'preflop'
  const actions = strategy.actions.map(({ action, probability, ev }) => ({
    action, probability, ev: chart ? null : ev, points: chart ? ev : null,
  }))
  const top = strategy.actions.reduce((a, b) =>
    b.ev > a.ev || b.ev === a.ev && b.probability > a.probability ? b : a)
  const contestable = g.pot + legal.callAmount
  const original = byId.get(config.id)
  const preset = original && original.seats === g.players.length && original.stack === config.stack &&
    original.position === position(g) && original.bigBlind === g.bigBlind && original.pot === config.pot &&
    original.facing === config.facing && original.cards.join() === g.players[0].cards.join() &&
    original.board.join() === g.board.join() ? original : null
  return {
    id: preset?.id ?? 'custom', title: preset?.title ?? '自定义训练', topic: preset?.topic ?? '自定义',
    description: preset?.description ?? '', street: g.street, seats: g.players.length, stack: config.stack,
    cards: g.players[0].cards.slice(), board: g.board.slice(), position: position(g), starting: startingClass(g),
    pot: g.pot, currentBet: g.currentBet, callAmount: legal.callAmount, legal, contestable,
    bigBlind: g.bigBlind, odds: legal.callAmount / contestable, opponents: g.players.filter(p => !p.folded).length - 1,
    raises: g.history.filter(a => a.street === g.street && a.type === 'raise').length,
    model: strategy.model, equity: strategy.equity, equityModel: strategy.equityModel,
    depth: strategy.spot?.depth ?? config.stack / g.bigBlind, nextStreet: strategy.nextStreet,
    futureCards: strategy.futureCards, terminal: strategy.terminal, rankAware: false, bonus: 0,
    actions, best: top.action,
  }
}

export function gradeTraining(decision, action) {
  const graded = gradeAction(decision, action)
  const lesson = byId.get(decision.id)?.lesson ?? ''
  return { ...graded, lesson, reason: lesson && graded.score !== null ? graded.reason + lesson : graded.reason }
}

const storageKey = 'holdem.training.v1'
const counters = () => ({ attempts: 0, scored: 0, correct: 0, scoreSum: 0 })
export const emptyTraining = () => ({ ...counters(), byId: {}, byStreet: {} })

function addAttempt(record, score) {
  record.attempts++
  if (score === null) return
  record.scored++
  record.correct += Number(score >= 95)
  record.scoreSum += score
}

// One explicit submission per attempt, including retries. Unmodelled amounts
// are tracked but cannot inflate or depress the average or the success rate.
export function recordTraining(progress, decision) {
  const { id, street, score } = decision
  requireInput((id === 'custom' || byId.has(id)) && Object.hasOwn(streets, street), '练习题目无效')
  requireInput(score === null || Number.isInteger(score) && score >= 0 && score <= 100, '请先提交行动')
  addAttempt(progress, score)
  addAttempt(progress.byId[id] ??= counters(), score)
  addAttempt(progress.byStreet[street] ??= counters(), score)
  return progress
}

function checkedProgress(data) {
  const result = emptyTraining()
  const fields = Object.keys(counters())
  function copy(record, into) {
    for (const key of fields) {
      const n = record?.[key]
      requireInput(Number.isSafeInteger(n) && n >= 0, '训练统计无效')
      into[key] = n
    }
    requireInput(into.correct <= into.scored && into.scored <= into.attempts &&
      into.scoreSum <= 100 * into.scored && into.scoreSum >= 95 * into.correct, '训练统计不一致')
  }
  copy(data, result)
  for (const group of ['byId', 'byStreet']) {
    const sums = counters()
    for (const [key, entry] of Object.entries(data[group])) {
      requireInput(group === 'byId' ? key === 'custom' || byId.has(key) : Object.hasOwn(streets, key), '练习记录未知')
      copy(entry, result[group][key] = counters())
      for (const field of fields) sums[field] += entry[field]
    }
    requireInput(fields.every(key => sums[key] === result[key]), '训练统计总数不一致')
  }
  return result
}

export function loadTraining() {
  try {
    return checkedProgress(JSON.parse(localStorage.getItem(storageKey)))
  } catch {
    return emptyTraining()
  }
}

export function saveTraining(progress) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(checkedProgress(progress)))
    return true
  } catch {
    return false
  }
}

const pct = ratio => (100 * ratio).toFixed(1) + '%'
const stageAdvice = {
  preflop: ['位置', '把相同底牌放在前位和庄位，数一数还有多少玩家可以加注。'],
  flop: ['多人底池', '找出身后还没行动的对手，再判断跟注能否结束本轮下注。'],
  turn: ['底池赔率', '比较同一张转牌下的两种全下金额，先算各自的保本权益。'],
  river: ['诈唬捕捉', '先列出更强的价值牌，再找没有完成的听牌，最后检查自己阻断了哪些组合。'],
}

// Choose practice topics from observed counts, not money won in a handful
// of high-variance pots. The mistake vault is selective, not a denominator
// for a player's error rate. Only read its marks, never the archived hands.
export function trainingPlan(session, progress = emptyTraining()) {
  const career = session?.book?.career
  const hero = career?.totals?.[0] ?? {}
  const hands = hero.hands ?? 0
  const suggestions = []
  function add(priority, topic, title, evidence, advice, stage) {
    const ids = trainingPresets.filter(p => p.topic === topic && (!stage || p.street === stage)).map(p => p.id)
    if (ids.length) suggestions.push({ priority, title, evidence, advice, topic, presetIds: ids })
  }
  const mistakes = {}
  for (const drill of session?.drills ?? []) {
    for (const m of drill.marks ?? []) {
      if (!Object.hasOwn(streets, m.street) || !Number.isFinite(m.score) || m.score >= 95) continue
      const row = mistakes[m.street] ??= { count: 0, points: 0 }
      row.count++
      row.points += m.score
    }
  }
  for (const [stage, data] of Object.entries(mistakes)) {
    if (data.count < 2) continue
    const [topic, advice] = stageAdvice[stage]
    const avg = Math.round(data.points / data.count)
    add(80 + Math.min(data.count, 10) + (100 - avg) / 4, topic, '重练' + names[stage] + '决策',
      '已保存的错题中有 ' + data.count + ' 次' + names[stage] + '决策，平均 ' + avg + ' 分。', advice, stage)
  }
  if (hands >= 30 && (hero.vpip - hero.pfr) / hands >= 0.19) {
    add(65, '位置', '比较开池和跟入',
      '累计 ' + hands + ' 手，主动入池率 ' + pct(hero.vpip / hands) + '，翻前加注率 ' + pct(hero.pfr / hands) + '。',
      '回想哪些跟注容易招来后位加注。用同一手 A9o 对比前位与庄位的选择。')
  }
  if (hero.threeBetOpp >= 15 && (hero.threeBet / hero.threeBetOpp < 0.06 || hero.threeBet / hero.threeBetOpp > 0.23)) {
    add(69, '盲位防守', '判断何时再加注',
      '有 ' + hero.threeBetOpp + ' 次翻前再加注机会，你选择了 ' + hero.threeBet + ' 次。',
      '在小盲和大盲分别练一次。比较已经投入的盲注、开池位置和翻牌后的行动顺序。')
  }
  if (hero.foldOpp >= 20 && (hero.folds / hero.foldOpp > 0.70 || hero.folds / hero.foldOpp < 0.25)) {
    add(71, '底池赔率', '用价格检查跟注',
      '翻牌后面对下注 ' + hero.foldOpp + ' 次，你弃牌 ' + hero.folds + ' 次。',
      '同一听牌面对不同金额时，先算新增跟注额占跟注后底池的比例，再判断是否值得继续。')
  }
  if (hero.showdown >= 15 && hero.wonShowdown / hero.showdown < 0.40) {
    add(74, '诈唬捕捉', '复查河牌跟注',
      '累计摊牌 ' + hero.showdown + ' 次，赢得底池或分池 ' + hero.wonShowdown + ' 次。',
      '摊牌输赢也受发牌影响。先练判断哪些更弱的牌会下注，再决定是否跟注。')
  }
  if (hero.calls >= 20 && hero.aggressive / hero.calls < 0.8) {
    add(67, '价值下注', '寻找主动取价值的机会',
      '翻牌后你跟注了 ' + hero.calls + ' 次，下注和加注合计 ' + hero.aggressive + ' 次。',
      '在河牌轮到你最后行动时，先找出愿意跟注的较弱牌，再比较下注尺度。')
  }
  const early = career?.positions?.UTG, late = career?.positions?.BTN
  if (early?.hands >= 12 && late?.hands >= 12 && early.vpip / early.hands > late.vpip / late.hands) {
    add(73, '位置', '比较前位和庄位的入池率',
      'UTG 的 ' + early.hands + ' 手中入池率为 ' + pct(early.vpip / early.hands) +
        '，庄位的 ' + late.hands + ' 手为 ' + pct(late.vpip / late.hands) + '。',
      '不同人数的牌桌可能影响统计。先在相同人数下比较相同底牌的位置差异。')
  }
  for (const p of trainingPresets) {
    const record = progress?.byId?.[p.id]
    if (!record || record.scored < 3 || record.correct / record.scored >= 0.65) continue
    add(72 + 10 * (1 - record.correct / record.scored), p.topic, '回顾「' + p.title + '」',
      '这道题有 ' + record.scored + ' 次有效作答，其中 ' + record.correct + ' 次达到 95 分。',
      '先独立选择一次，再对照解释和建议频率，最后尝试同主题的另一道题。')
  }
  const baseline = hands ? '已记录 ' + hands + ' 手实战。' : '暂时没有已结算的实战手牌。'
  add(2, '位置', '先练同牌不同位置', baseline + '可以从一组位置对照题开始。',
    '观察前位与庄位身后还有多少人，再对比同一手牌的开池范围。')
  add(1, '底池赔率', '比较两种全下价格', baseline + '两道练习固定底牌和公共牌，只改变投入金额。',
    '把跟注额除以跟注后可分得的总底池，比较不同价格对应的保本权益。')
  const chosen = new Set()
  const plan = []
  for (const { priority, ...suggestion } of suggestions.sort((a, b) => b.priority - a.priority)) {
    if (chosen.has(suggestion.topic)) continue
    chosen.add(suggestion.topic)
    plan.push(suggestion)
    if (plan.length === 4) break
  }
  return plan
}
