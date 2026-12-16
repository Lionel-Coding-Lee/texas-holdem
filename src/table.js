import { logo, icon, coin, card, back, chips, rank, diamond } from './art.js'
import { botStyle } from './bots.js'
import { legalActions } from './engine.js'
import { evaluate } from './evaluator.js'
import { revealed, ended, livePlayers, standings } from './session.js'
import { summarize } from './metrics.js'

const format = new Intl.NumberFormat('en-US')
export const fmt = n => format.format(n)
export const signed = n => (n > 0 ? '+' : '') + fmt(n)
export const streetName = { preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌' }
export const actionName = { ante:'前注', straddle:'抓盲',bomb:'底注',sb: '小盲', bb: '大盲', fold: '弃牌', call: '跟注', check: '过牌', bet: '下注', raise: '加注' }
export const modeName = { classic:'经典赛', squid:'鱿鱼游戏', knockout:'淘汰赛',cash:'现金桌',short:'短牌',hunter:'猎人赛',bomb:'底注翻牌',double:'双牌面' }
export const byOrbit = mode => !['cash','knockout','hunter'].includes(mode)
export const modeIcon = mode => ({classic:'cards',knockout:'trophy',cash:'coins'})[mode]||mode
export function finalTitle(g) {
  const ranking = standings(g)
  const myRank = ranking.find(p=>p.id===0).rank
  const winners = ranking.filter(p=>p.rank===1)
  if (myRank===1) return winners.length>1?'你并列第一':'你赢得了整场牌局'
  const leader = !byOrbit(g.mode) && !g.cash && ranking[1].stack>0 ? '你已出局' :
    winners.length>1?'多人并列第一':winners[0].name+'夺冠'
  return leader+' · 你排名第 '+myRank
}
const seats = { 8:[0,6,1,2,3,4,5,7], 7:[0,6,1,2,4,5,7], 6:[0,1,2,3,4,5], 5:[0,1,2,4,5], 4:[0,1,3,5], 3:[0,2,4], 2:[0,3] }
export const place = (g,id) => seats[g.players.length][id]
export const nameOf = (g,id) => g.players[id].name
export const net = (g,id=0) => g.result.payouts[id] - g.players[id].committed + (g.result.squid?.delta[id] ?? 0)
export const collected = (g,id) => g.result.payouts[id] - g.result.refunds[id]
let heroSkin=0
export const portrait = id => `<span class="portrait"><span class="animal animal-${id}"></span></span>`
export const avatar = id => portrait(id===0?heroSkin:id===heroSkin?0:id)
export const $ = selector => document.querySelector(selector)
const dom = new Map()
function patch(selector, html, force=false) {
  if (force || dom.get(selector) !== html) {
    $(selector).innerHTML = html
    dom.set(selector,html)
  }
}
export function canFullscreen() {
  return !!(window.webkit?.messageHandlers?.toggleFullScreen || document.fullscreenEnabled || document.webkitFullscreenEnabled)
}
export function header({game:g,prefs}) {
  const expanded = document.fullscreenElement || document.webkitFullscreenElement || window.nativeFullScreen
  patch('#header', `<div class="topbar">
    <div class="brand">${logo}<div><h1>德州扑克</h1><div>TEXAS HOLD’EM</div></div></div>
    <div class="metadata">
      <button class="mode" data-do="ranking" aria-label="查看本场排名" title="${modeName[g.mode]} · 查看排名">${icon(g.mode==='classic'?'trophy':modeIcon(g.mode))}<b>${byOrbit(g.mode)?g.orbit+' / '+g.orbitLimit+' 圈':modeName[g.mode]}</b></button>
      <span class="hand-number">${icon('cards')}第 <b>${g.handNo}</b> 手</span>
      <span class="stakes">${icon('coins')}${g.mode==='bomb'?'<b>底注 '+fmt(g.bombBB*g.bigBlind)+'</b>':'<span>盲注</span><b>'+fmt(g.smallBlind)+' / '+fmt(g.bigBlind)+'</b>'}${g.ante?'<small>前注 '+g.ante+'</small>':''}</span>
    </div>
    <nav>
      <button class="start-table" data-do="new" title="选择模式与开新局" aria-label="选择模式与开新局">${icon('plus')}<span>新牌局</span></button>
      <button class="academy" data-do="train-home" title="训练中心 (T)" aria-label="训练中心">${icon('academy')}<span>训练</span></button>
      <button data-do="help" title="玩法与牌型" aria-label="玩法与牌型">${icon('book')}<span>牌型指南</span></button>
      <button data-do="history" title="牌局记录" aria-label="牌局记录">${icon('history')}<span>牌局记录</span></button>
      <button data-do="stats" title="战绩中心" aria-label="战绩中心">${icon('graph')}<span>战绩</span></button>
      <i></i>
      <button data-do="sound" title="${prefs.sound?'关闭':'开启'}音效" aria-label="${prefs.sound?'关闭':'开启'}音效">${icon(prefs.sound?'audio':'mute')}</button>
      ${canFullscreen() ? `<button class="full" data-do="full" title="切换全屏" aria-label="切换全屏">${icon(expanded?'shrink':'full')}</button>` : ''}
      <button data-do="settings" title="设置与新牌局" aria-label="设置与新牌局">${icon('settings')}</button>
    </nav></div>`)
}
function wager(p,g) {
  if (g.result || p.out || p.folded) return ''
  const label = p.allIn ? '全下' : p.lastAction ? actionName[p.lastAction.type] : ''
  if (!label) return ''
  return `<div class="wager pos-${place(g,p.id)}${p.allIn?' allin':''}">
    ${p.bet?chips(p.bet,g.bigBlind):''}
    <span>${label}${p.bet?` <b>${fmt(p.bet)}</b>`:''}</span>
  </div>`
}
const dealer = '<span class="dealer" aria-label="庄家" title="庄家"></span>'
function squidBadge(p,g) {
  const count = g.squid?.counts[p.id]
  return count && !p.out ? `<span class="catch" title="已抓 ${count} 只鱿鱼">${icon('squid')}${count}</span>` : ''
}
function hud(metrics) {
  const v=summarize(metrics)
  const pct=n=>n===null?'—':Math.round(100*n)
  return `<span class="hud-strip" title="总手数 · 主动入池率 · 翻前加注率 · 再加注率">
    <b>${v.hands}</b><span>V ${pct(v.vpip)}</span><span>P ${pct(v.pfr)}</span><span>3B ${pct(v.threeBet)}</span></span>`
}
function opponent(p,g,show,metrics) {
  const won = g.result?.winners.includes(p.id)
  const lost = p.out || p.folded
  const active = p.id === g.actor
  const state = p.out ? '出局' : p.folded ? '弃牌' : ''
  const faces = show && !lost
  const best = winningCards(g,p.id)
  const position = place(g,p.id)
  return `<button class="seat pos-${position}${active?' active':''}${lost?' inactive':''}${won?' won':''}" data-do="profile" data-id="${p.id}" title="${p.name} · ${botStyle(p.id)}">
    <span class="pair${faces?' open':''}">${lost?`<span>${state}</span>`:faces?p.cards.map(c=>card(c,won&&best.includes(c)?'best':'')).join(''):back+back}</span>
    ${avatar(p.id)}
    <span class="plate"><strong>${p.name}</strong><span>${coin}${fmt(p.stack)}</span></span>
    ${g.dealer===p.id?dealer:''}
    ${squidBadge(p,g)}
    ${g.hunter?.points[p.id]?`<span class="catch hunt-badge">${icon('hunter')}${g.hunter.points[p.id]}</span>`:''}
    ${metrics&&!p.out?hud(metrics):''}
    ${won?`<span class="win-tag">${icon('trophy')}${fmt(collected(g,p.id))}</span>`:active?'<span class="thinking"><i></i><i></i><i></i></span>':''}
  </button>${wager(p,g)}`
}
export function handDescription(hand) {
  const {category, name, best} = hand
  if (category === 2) return name + '  ' + rank(best[0]) + '、' + rank(best[2])
  if (category === 6) return name + '  ' + rank(best[0]) + ' 带 ' + rank(best[3])
  if (name === '皇家同花顺') return name
  return name + '  ' + rank(best[0])
}
export function handName(g) {
  const me = g.players[0]
  if (me.out) return '观战中'
  const describe=board=>handDescription(evaluate([...me.cards,...board],g.mode))
  return g.board2?.length ? [g.board,g.board2].map(b=>evaluate([...me.cards,...b],g.mode).name).join(' / ') : describe(g.board)
}

function winningCards(g,id) {
  if (!g.result?.showdown) return []
  if (!g.result.hands2) return g.result.hands[id]?.best || []
  return [g.result.hands,g.result.hands2].flatMap((hands,index)=>
    g.result.pots.some(p=>p.boards[index].winners.includes(id)) ? hands[id].best : [])
}
export function draw(session, fresh=false) {
  const {game:g,prefs} = session
  heroSkin=prefs.heroAvatar||0
  document.body.dataset.felt=prefs.felt||'auto'
  document.body.dataset.back=prefs.back||'blue'
  document.body.classList.toggle('four-color', prefs.fourColor)
  document.body.classList.toggle('squid-mode', !!g.squid)
  document.body.classList.toggle('hud-on', !!prefs.hud)
  document.body.dataset.mode=g.mode
  $('.scene').classList.toggle('twin',!!g.board2)
  $('.scene').classList.toggle('crowded',g.players.length>6)
  const me = g.players[0], show = revealed(g)
  header(session)
  patch('#players', g.players.slice(1).map(p=>opponent(p,g,show,prefs.hud && session.book.career.totals[p.id])).join('') + wager(me,g),fresh)
  const total = g.pot - (g.result?.refunds.reduce((a,b)=>a+b,0) || 0)
  $('#pot').classList.toggle('large',total>=1000)
  patch('#pot', `${chips(total,g.bigBlind,true)}<span class="amount">底池 <b>${fmt(total)}</b></span>`)
  const board = $('#board')
  if (!g.board2) while(board.children.length>5)board.lastChild.remove()
  for (let i=0;i<(g.board2?10:5);i++) {
    const lane=i<5?0:1, pos=i%5, cards=lane?g.board2:g.board
    const c=cards[pos], pot=g.result?.pots[0]
    const winner=(pot?.boards?.[lane]??pot)?.winners[0]
    const best=(lane?g.result?.hands2:g.result?.hands)?.[winner]?.best ?? []
    const high=best.includes(c)?'best':''
    const id = (c || '-') + high
    if (!fresh && board.children[i]?.dataset.key === id) continue
    const slot = document.createElement('div')
    slot.dataset.key = id
    slot.className = c ? 'slot' : 'slot empty'
    if (c) {
      slot.innerHTML = card(c,high)
      if (!g.result) {
        slot.classList.add('turnover')
        slot.style.animationDelay = 85 * (cards.length===3?pos:0) + 55*lane + 'ms'
      }
    } else slot.innerHTML = diamond
    if (board.children[i]) board.children[i].replaceWith(slot)
    else board.append(slot)
  }
  const variant = g.board2&&g.mode!=='double'?'发两次':['classic','squid','knockout'].includes(g.mode)?'':modeName[g.mode]
  const label = (variant?variant+' · ':'')+(g.result ? (g.result.showdown?'摊牌':'本手结束') : streetName[g.street])
  const fish=g.squid
  patch('#round',fish ? `<button class="shoal" data-do="ranking" title="查看鱿鱼与排名">${label}<span>${icon('squid')}${fish.remaining?'剩 '+fish.remaining+' / '+fish.total:'已结赏金'}</span>${fmt(fish.unit)} / 只</button>` : `<i></i>${diamond}<b>${label}</b>${diamond}<i></i>`)
  const won = g.result?.winners.includes(0)
  patch('#hero', me.out ? `<button class="spectating" data-do="ranking">${icon('trophy')}已出局 · 查看排名</button>` : `<div class="holding${me.folded?' folded':''}${won?' winning':''}">
    ${me.cards.map(c=>card(c,won && winningCards(g,0).includes(c)?'best':'')).join('')}</div>
    ${g.dealer===0?dealer:''}
    ${squidBadge(me,g)}
    ${g.actor===0?`<button class="strength strategy-link" title="查看策略分析" data-do="analysis">${handName(g)}${icon('graph')}分析</button>`
      :`<span class="strength${won?' payout':''}">${won?icon('trophy')+' ':''}${me.folded?'已弃牌':handName(g)}</span>`}`,fresh)
  const scene = $('.scene')
  scene.classList.remove('dealing')
  if (fresh) {
    void scene.offsetWidth
    scene.classList.add('dealing')
  }
}
function myInfo(g) {
  const me = g.players[0], active = g.actor === 0
  const summary = active?'轮到你':me.out?'观战中':g.result?'已结算':me.folded?'已弃牌':me.allIn?'已全下':g.actor===null?'等待发牌':'等待中'
  return `<button class="me ${active?'active':''}" data-do="profile" data-id="0" title="查看我的战绩">${avatar(0)}
    <span class="user-info"><span>你 <small>${active?'<i></i>':''}${summary}</small></span>
    <strong>${coin}${fmt(me.stack)}</strong></span></button>`
}
function finish(g,startingStack) {
  const {winners, showdown, hands, pots, squid} = g.result
  const first = winners[0]
  const text = winners.length===1 ? (nameOf(g,first)+'赢得 '+fmt(collected(g,first))) :
    pots.length > 1 ? '多个底池已结算' : g.result.hands2?'两面底池已结算':winners.length>3 ? winners.length+' 人平分底池' : winners.map(id=>nameOf(g,id)).join('、')+' 平分底池'
  const outcome = ended(g)
  const eliminated = !g.players[0].stack
  const title = outcome ? finalTitle(g) : text
  const success = outcome ? standings(g).some(p=>p.id===0 && p.rank===1) : winners.includes(0)
  let detail = showdown ? handDescription(hands[first]) : '其余玩家弃牌'
  if (g.result.hands2) detail=net(g)>=0?'双面摊牌':'双面结算'
  if (g.hunter) detail='本手悬赏 +'+g.result.hunter.delta[0]+' · 共 '+g.hunter.points[0]+' 分'
  if (squid) {
    detail = squid.winner===null?'主池平分，未发鱿鱼':squid.remaining?nameOf(g,squid.winner)+'抓到 1 只':'赏金 '+signed(squid.delta[0])
    if (outcome && squid.remaining) detail='本批未发完，免付赏金'
  }
  const subtitle = (outcome ? text+' · ' : '') + detail + (g.players[0].out ? ' · 观战中' : ' · 本手净额 '+signed(net(g)))
  const actions = g.cash&&!outcome ? `<div class="cash-actions">
    <button class="soft" data-do="cash-out">离场</button>
    <button class="soft" data-do="rebuy" ${g.players[0].stack>=startingStack?'disabled':''}>补充筹码</button>
    <button class="action gold" data-do="next" ${eliminated?'disabled':''}>下一手${icon('arrow')}</button></div>` : outcome
    ? `<button class="soft" data-do="ranking">${icon('trophy')}最终排名</button><button class="action gold" data-do="again">再来一局${icon('arrow')}</button>`
    : eliminated
    ? `<button class="soft" data-do="next">继续观战</button><button class="action gold" data-do="to-end">模拟至结束${icon('fast')}</button>`
    : `<button class="soft" data-do="${squid?.remaining===0?'ranking':'history'}">${icon('history')}${squid?.remaining===0?'赏金详情':'本手详情'}</button><button class="action gold" data-do="next">下一手${icon('arrow')}</button>`
  return `<div class="result">
    <div class="summary${success?' success':''}"><b>${success?icon('trophy'):''}${title}</b>
    <span>${subtitle}</span></div>${actions}</div>`
}
function waiting(g) {
  const skip = g.players[0].folded || g.players[0].allIn || revealed(g)
  const last = g.history.slice(-1)[0]
  const recent = last.type==='deal'? '发出'+streetName[g.street] : nameOf(g,last.player)+' '+(last.allIn?'全下':actionName[last.type])+(last.amount?' '+fmt(last.to):'')
  const settling = g.street==='river' || livePlayers(g).length===1
  const status = g.actor !== null ? nameOf(g,g.actor) + ' 正在思考' : settling ? '等待结算' : '等待发牌'
  return `<div class="waiting">
    <span>${recent}</span>
    <span class="wait-state">${status}<span class="dots"><i></i><i></i><i></i></span></span>
    <button class="soft" data-do="skip">${icon('fast')}${skip || (g.actor===null&&settling) ? '快速结算' : '跳过等待'}</button></div>`
}
const disabled = v=>v?'':'disabled'
export function presets(g,l) {
  const unopened = g.street==='preflop' && g.currentBet === g.bigBlind
  const sizes = unopened
    ? [2,3,5].map(n=>[n+' BB', n*g.bigBlind])
    : [['半池',.5],['¾ 池',.75],['满池',1]].map(([label,f])=>[label,g.currentBet + Math.round((g.pot+l.callAmount)*f)])
  return sizes.concat([['全下',l.maxRaiseTo]])
}
function controls(g,l) {
  const allIn = l.callAmount === g.players[0].stack
  return `<div class="sizing${l.canRaise?'':' locked'}">
    <div class="quick">${presets(g,l).map(([label,value])=>`<button ${disabled(l.canRaise)} data-do="set" data-value="${value}">${label}</button>`).join('')}</div>
    <div class="slider">
      <button ${disabled(l.canRaise)} data-do="less" aria-label="减少加注">${icon('minus')}</button>
      <input id="range" aria-label="下注总额滑块" type="range" min="0" max="1000" step="1" value="0" ${disabled(l.canRaise)}>
      <button ${disabled(l.canRaise)} data-do="more" aria-label="增加加注">${icon('plus')}</button>
      <input id="amount" aria-label="下注总额" title="本轮下注总额" type="text" inputmode="numeric" maxlength="6" ${disabled(l.canRaise)}>
    </div></div>
    <div class="actions">
      <button data-do="fold" class="action fold" title="弃牌 (F)" ${disabled(l.canFold)}>弃牌</button>
      <button data-do="call" class="action green${allIn?' last-chips':''}" title="过牌或跟注 (C)">${l.canCheck?'过牌':allIn?'全下跟注':'跟注'}${l.callAmount?`<b>${fmt(l.callAmount)}</b>`:''}</button>
      <button data-do="raise" class="action gold" title="下注或加注 (R)" ${disabled(l.canRaise)}><span id="verb">加注</span><b id="raise"></b></button>
    </div>`
}
export function dock(g,startingStack) {
  const l = legalActions(g)
  const html = g.result ? finish(g,startingStack) : g.actor===0 ? controls(g,l) : waiting(g)
  $('#dock').innerHTML = `<div class="dock-in ${g.actor===0?'playing':g.result?'settled':'watching'}">${myInfo(g)}${html}</div>`
  $('#announcer').textContent = g.actor===0 ? '轮到你，'+handName(g)+'，底池 '+fmt(g.pot) : $('#dock').textContent
}
export function showAmount(g,n,typing=false) {
  const {minRaiseTo:min,maxRaiseTo:max,canRaise} = legalActions(g)
  if (!canRaise) return
  $('#verb').textContent = n===max ? '全下' : g.currentBet ? '加注至' : '下注'
  $('#raise').textContent = fmt(n)
  if (!typing) $('#amount').value = n
  const fraction = max===min ? 1 : Math.sqrt((n-min)/(max-min))
  $('#range').value = Math.round(1000 * fraction)
  $('#range').style.setProperty('--fill', (fraction*100)+'%')
  $('.quick').querySelectorAll('button').forEach(button=>button.classList.toggle('selected',+button.dataset.value===n))
  $('[data-do="less"]').disabled = n<=min
  $('[data-do="more"]').disabled = n>=max
  $('#range').disabled = min===max
}
