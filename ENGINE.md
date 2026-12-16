# 德州扑克引擎 API

发牌与评牌核心是两个独立的 ESM 模块，无第三方依赖。座位号从 0 开始，按顺时针增加。牌如 `'As'`、`'Td'`，花色 `s h d c`。数额为整数。引擎的行动与推进函数修改传入的 state 并返回同一个 state。

## src/engine.js

- `createGame({names=['你','林','乔','安','晴','齐'], startingStack=2000, smallBlind=10, bigBlind=20, dealer=0, stacks}={}, rng=Math.random)` 自动开第一手，允许 2–9 人。测试时可传入与 names 等长的 stacks 数组指定每座初始筹码。
- `legalActions(state)` 只针对当前 actor 返回如下对象。没有 actor 时返回 null。
- `act(state, {type:'fold'|'check'|'call'|'raise', to?})` 执行一次。下注和加注都用 raise，to 是当前街个人总下注数。跟注不足时 call 自动全下。非法行动抛错。
- `advance(state)` 只在 `state.actor === null && !state.result` 时调用。每次推进一街（翻牌、转牌、河牌）或结算一次。全下后需继续调用到有 result。只剩一人未弃牌时下一次 advance 直接结算。
- `nextHand(state, rng=Math.random)` 在有 result 后调用，盲注轮换并开始下一手。少于 2 人尚有筹码会报错。UI 可自行决定玩家 0 出局后结束。变更盲注可在调用此函数前修改 state.smallBlind 和 state.bigBlind。

```js
const legal = {
  canFold, canCheck, canCall, canRaise, // boolean
  callAmount, // 实际需补，最多为自己的余额
  minRaiseTo, maxRaiseTo, // 无法加注时均为 null，短全下允许时 min = max
}

const state = {
  handNo, dealer, sb, bb, smallBlind, bigBlind, // sb bb 是座位号
  street, // 'preflop' | 'flop' | 'turn' | 'river'，结算后保留
  actor, // 当前需行动的座位号，等待推进或已结算时为 null
  board, // 0/3/4/5 张公共牌数组
  currentBet, // 当前街跟注目标总额
  minRaise, // 下一次完整加注的最小增加量
  pot, // 含本街所有下注，结算后保留总额
  players: [{
    id, name, stack, // id 为座位号，stack 为身后剩余筹码，结算后已加上分配到的筹码
    cards, // 2 张底牌，未参与本手时为空
    bet, committed, // 本街已下、本手累计投入，结算后保留
    folded, allIn, out, // out 表示本手开始前已出局，本手刚出局用 result.busted 判定
    lastAction, // 本街最后一次操作，对象同 history 中的下注记录，或 null
  }],
  history: [ // 只保留本手，UI 如需往手需自行保存
    {street, type, player, amount, to, allIn}, // type='sb'|'bb'|'fold'|'check'|'call'|'bet'|'raise'，amount 本次新增，to 本街个人累计
    {street, type:'deal', cards}, // 新增的公共牌
  ],
  result: null, // 结算后如下
  // 另含剩余牌堆及行动顺序的内部字段，请勿展示给玩家或传给 AI 作决策
}

const result = {
  showdown, // boolean，有多名未弃牌选手时为 true
  winners, // 赢得底池（含边池）的座位号数组，未被跟注的退回不算
  payouts, // 按座位号的分配数额数组，含退回
  refunds, // 按座位号的退回数组
  hands, // 按座位号的 evaluate 结果数组，非摊牌和已弃牌为 null
  pots: [{amount, eligible, winners}], // 主池、边池，eligible 和 winners 为座位号数组
  busted, // 本手新出局的座位号数组
}
```

## src/evaluator.js

- `DECK` 和 `SHORT_DECK` 分别包含 52 和 36 张牌，已冻结。用 `deckFor(mode)` 选择。
- `score(cards, mode)` 快速计算 2–7 张牌的分值，越大越好，同值平局。短牌传入 `'short'`，同花大于葫芦，A6789 为最小顺子。调用 `evaluate` 时同样传入模式。
- `evaluate(cards)` 返回 `{score, category, name, best}`。best 是最佳五张字符串数组。category 数字 0–8 对应高牌、一对、两对、三条、顺子、同花、葫芦、四条、同花顺，皇家同花顺为 8 并单独命名。name 是中文牌型名。也支持 2–4 张，用于未翻牌时显示当前对子或高牌。

## src/session.js

游戏层使用 `newSession(options, prefs)` 和 `step(session, action?)`，确保在引擎结算后同步赏金、玩家统计及出局信息。发下一手时调用 `startNext(session)`，结束判定用 `ended(session.game)`。不要对常规 UI 直接调用底层 `nextHand`，否则会跳过圈数与鱿鱼批次更新。

- 游戏限定 2 至 8 人。`classic`、`squid`、`short`、`double` 和 `bomb` 按圈结束，`orbit`、`orbitLimit` 和本圈待坐庄的 `pendingDealers` 一起记录进度。另有 `knockout`、`hunter` 和 `cash`。
- 前注和统一底注作为死钱记入 `committed`，抓盲纳入 `bet`。对应历史事件为 `ante`、`bomb`、`straddle`。双牌面和全下发两次时，`board2` 存放第二组公共牌，`sharedCount` 表示两面共享的前缀长度，发牌事件含 `cards2`。摊牌时 `hands2` 是第二面牌力，`pots[i].boards` 记录每面独立的金额与赢家。
- `rebuy(session)` 和 `cashOut(session)` 只在现金桌的两手之间生效。补充筹码记录于 `game.cash.history`，不计盈利。猎人赛的 `game.hunter.points` 不改变下注筹码。
- `standings(game)` 返回排名行，每行包含 `id`、`name`、`stack`、`bustedAt` 和 `rank`。本手未结束时按手前筹码计算。
- 鱿鱼模式的 `game.squid` 保存当前批次、单价、余量和每座持有只数。`game.result.squid.delta` 是本手赏金净收付，已计入最终 `stack`。计算手牌净额时在 `payouts[id] - committed` 上加 `delta[id]`。赏金与主池、边池明细分开，分池逻辑不变。
- `save(session)` 和 `load()` 在本机存取。旧版无模式字段的存档自动迁移为淘汰赛。`snapshot(game)` 给复盘使用，不包含未亮出的对手底牌、烧牌、剩余牌堆。

## src/bots.js

`actionStrategy(game, seatIndex, difficulty, rng)` 返回当前合法行动分布。`actions` 每项包含 `action`、`probability`、`ev`。`chooseAction` 按分布抽样后返回引擎动作。`model` 区分 `preflop` 起手牌表、`estimate` 估计响应、`showdown` 直接摊牌和 `river-solver` 单挑河牌求解。`equityModel` 标注起手牌表、抽样或穷举。常规翻前分值是经验估计，不作为实测 EV。

`src/river-solver.js` 以两名尚未弃牌的牌手和有限下注树为条件，使用 `poker-flopsolve` 的 DCFR 求解，无法建模时返回 `null` 并改用本地策略。玩家面板的分析固定使用当前本人底牌及公开信息构造的随机种子，不消耗对局中的随机数。

短筹码单挑的 `push-fold` 模型用抽样权益表和 CFR+。其余翻前行动按位置和加注历史选择参考范围。`rangeFor` 提供标准牌的 169 格或短牌的 81 格分布。公开行为计数在发牌时冻结到 `reads`。末圈名次偏好会调整频率，此时 `rankAware` 为真。

## 统计、复盘、备份与训练

- `src/metrics.js` 累加已结算牌谱的原始计数，`src/career.js` 记录本场及跨场指标。创建新局时将旧会话作为 `newSession` 第三个参数传入以延续战绩。
- `replayAt(hand,i)` 从公开快照重建恰好执行 i 条记录后的状态。只有最后的结算步骤能看到实际摊牌。实战与复盘共用 `coachStrategy`，`reviewDecision` 在行动前评分，`gradeAction` 只对覆盖的合法行动给分。
- `src/saves.js` 处理三个手动槽位。跨设备导入先用 `importSave` 校验压缩文本、牌堆和行动回放，得到独立会话。确认后再写入本地自动档。存档含私有信息，禁止将其作为对手决策输入。
- `src/training.js` 的 `trainingState` 从标准 52 张牌构造公开情景。`trainingDecision` 与 `gradeTraining` 提供参考行动及答题评分。`trainingPlan` 按公开统计、错题和练习进度生成推荐。练习计数单独保存在 `holdem.training.v1`。

