import { icon, card, coin } from './art.js'
import { fmt, signed, net, avatar, portrait, nameOf, streetName, actionName, modeName, modeIcon, byOrbit, finalTitle } from './table.js'
import { botStyle } from './bots.js'
import { snapshot, ended, standings } from './session.js'
import { metricGrid } from './statistics.js'

const ranks = [
  ['皇家同花顺','同花色的 10 到 A','As Ks Qs Js Ts'],
  ['同花顺','同花色的五张连牌','9h 8h 7h 6h 5h'],
  ['四条','四张同点数的牌','Jc Js Jh Jd 7s'],
  ['葫芦','三条加一对','Qd Qs Qh 8c 8s'],
  ['同花','五张同花色的牌','Ad Jd 8d 5d 2d'],
  ['顺子','五张连续点数的牌','8c 7d 6s 5d 4h'],
  ['三条','三张同点数的牌','9s 9h 9c Kd 5s'],
  ['两对','两组不同的对子','Ks Kh 4s 4c 8d'],
  ['一对','两张同点数的牌','Th Td As 7s 2d'],
  ['高牌','未组成以上牌型','As Jd 9h 6c 3s'],
]
const mini = cards => `<span class="mini">${cards.map(c=>card(c)).join('')}</span>`
export function frame(title, content, kind, heading) {
  return `<section class="panel ${kind}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="panel-top"><h2 id="modal-title">${icon(heading)}${title}</h2>
    <button class="square" data-do="close" title="关闭" aria-label="关闭">${icon('close')}</button></div>
    ${content}</section>`
}
export function help(rules=false,mode='classic') {
  const short = mode==='short'
  const shortExamples=['As Ks Qs Js Ts','Th 9h 8h 7h 6h','Jc Js Jh Jd 7s','Ad Jd 9d 8d 6d','Qd Qs Qh 8c 8s','9c 8d 7s 6d Ah','9s 9h 9c Kd 6s','Ks Kh 6s 6c 8d','Th Td As 7s 6d','As Jd 9h 7c 6s']
  const order=short?[0,1,2,4,3,5,6,7,8,9]:ranks.map((_,i)=>i)
  const table = order.map((k,i)=>{
    const [n,d,c]=ranks[k]
    return `<li><em>${i+1}</em><div><b>${n}</b><small>${d}</small></div>${mini((short?shortExamples[i]:c).split(' '))}</li>`
  }).join('')
  return frame('牌型指南', `<div class="tabs">
    <button class="${rules?'':'chosen'}" data-do="help">牌型从大到小</button>
    <button class="${rules?'chosen':''}" data-do="rules">玩法与快捷键</button>
    </div><div class="scroll">
    ${rules ? `<article>
    <h3>怎样赢下一手</h3>
    <p>让其他玩家都弃牌，或在摊牌时亮出最好的五张牌。你可以使用两张、一张或零张底牌。花色不分大小。${short?'短牌只用 6 至 A 的 36 张牌，A、6、7、8、9 是最小顺子，同花大于葫芦。':'A 可以作最大牌，也能组成 A、2、3、4、5 的小顺子。'}</p>
    <h3>从盲注到摊牌</h3>
    <p>D 表示庄家。顺时针下一位下小盲，再下一位下大盲。单挑时庄家下小盲。每人获得两张底牌，从大盲下一位开始行动。</p>
    <p>首轮结束后依次发出翻牌三张、转牌一张、河牌一张。每次发牌后从庄家后第一位可以行动的玩家开始新一轮下注。</p>
    <h3>轮到你时</h3>
    <p>过牌可以保留手牌，跟注要补齐差额。弃牌会放弃本手已投入的筹码。加注框内显示的是本轮要下到的总额。BB 代表一个大盲。半池和满池按补齐跟注后的底池计算。</p>
    <p>全下会押上剩余筹码。只有投入相同部分的玩家能争夺对应的底池，未被跟注的部分会退回。多个小额全下累计达到完整加注量后，已行动的玩家才能再次加注。</p>
    <h3>平局与淘汰</h3>
    <p>牌型相同时先比组成牌型的点数，再按大小比其余单牌，最佳五张完全相同则平分。多出的单枚筹码从庄家后第一位赢家开始分配。</p>
    <h3>圈数与排名</h3>
    <p>经典赛和鱿鱼游戏中，每位仍在场的牌手都做过庄算一圈。默认十圈，八人全程在场时共 80 手。达到指定圈数后按筹码排名，同筹码并列。出局越晚排名越高，同手出局看手前筹码。只剩一人时提前结束。设置前注后，每人发牌前先投入前注，不抵扣盲注或跟注。</p>
    <p>点顶部的圈数查看排名。提前出局后，可以观战或快速模拟至结束。淘汰赛不限圈数，你夺冠或出局时结束。</p>
    <h3>鱿鱼游戏</h3>
    <p>每批发本批开局人数减一只。独赢主池可拿一只，可以重复拿。平分主池不发，只赢边池不发。发完后，每位没拿到的玩家向持有者按只数支付赏金。每批按开始时的大盲定价。</p>
    <p>例如四人桌，甲有两只、乙有一只，每只 20。丙和丁各付 60，甲共收 80，乙共收 40。筹码不足时最多付清余额，按只数比例分配。已经出局的玩家不参与收付。整场结束时未发完的批次不结算。</p>
    <h3>变体与附加规则</h3>
    <p>短牌使用 36 张牌，同花大于葫芦，顺子大于三条。底注翻牌局每人付约定底注，跳过翻前下注。双牌面从翻牌开始发两组公共牌，每个底池分成两半，各自比牌，奇数筹码归第一面。</p>
    <p>开启「全下发两次」后，若河牌前至少两人还在争夺底池且没有后续下注，已发的公共牌共用，剩余牌发两次。开启抓盲后，三人及以上由大盲下一位强制下 2 BB，余额不足则跳过。</p>
    <p>猎人赛每淘汰一人发放 100 悬赏积分，由赢得该玩家最后参与的底池的牌手分配，积分不能下注。现金桌可在手间补充筹码或离场，名次按筹码减累计买入计算。所有数字都是虚拟筹码或积分。</p>
    <h3>混合策略</h3>
    <p>轮到你时，点击底牌下方的牌型可查看建议频率和估计收益。电脑按频率选择行动，只使用自己的底牌和公开信息。单挑河牌在适用时用本地求解器近似计算策略。其他场景综合起手牌表、胜率估计、筹码与对手风格。</p>
    <h3>键盘操作</h3>
    <p><kbd>T</kbd> 进入训练中心。可练习预设题目或自选底牌、公共牌、下注和筹码。训练期间牌桌暂停，答题不影响正式战绩。</p>
    <p><kbd>F</kbd> 弃牌　<kbd>C</kbd> 跟注或过牌　<kbd>R</kbd> 下注或加注</p>
    <p><kbd>←</kbd> <kbd>→</kbd> 调整金额　<kbd>空格</kbd> 下一手　<kbd>Esc</kbd> 关闭面板</p>
    </article>` : `${short?'<h3>短牌 · 同花大于葫芦，A6789 是最小顺子</h3>':''}<ol class="ranks">${table}</ol><p class="note">从两张底牌和五张公共牌中选最强的五张。花色不分大小。</p>`}
    </div>`,'help','book')
}
function row(label,key,value,choices,group) {
  return `<div class="option"><label>${label}</label><div>${choices.map(([v,text])=>`<button class="${value===v?'chosen':''}" data-do="option" data-group="${group}" data-key="${key}" data-value='${JSON.stringify(v)}' aria-pressed="${value===v}">${text}</button>`).join('')}</div></div>`
}
export function settings({ prefs }, draft, tab='new') {
  const pref = (label,key,values) => row(label,key,prefs[key],values,'prefs')
  const opt = (label,key,values) => row(label,key,draft[key],values,'game')
  const personal = tab==='prefs'
  const description = {
    classic: '按设定圈数打完后按筹码排名。全员都在时共 <b id="orbit-count">'+(draft.seats*draft.orbitLimit||'—')+'</b> 手。',
    squid: '每批先发 '+(draft.seats-1)+' 只，独赢主池拿一只，可重复拿。发完后，没拿到的人按只数支付赏金。',
    knockout: '不限制圈数。赢得所有筹码或你的筹码用完时，本场结束。',
    short:'36 张牌，点数从 6 到 A。A6789 是最小顺子，同花大于葫芦，顺子大于三条。',
    cash:'虚拟筹码不限手数。手间可补至起始筹码或离场。电脑输光后补充，按累计净赢排名。',
    hunter:'淘汰一名牌手可得 100 悬赏积分。积分独立于筹码，排名按淘汰赛规则。',
    bomb:'每人先付统一底注，跳过大小盲和翻前下注，直接进入翻牌圈。',
    double:'每手同时发两组公共牌。每个底池分两半，A、B 两面分别比牌。',
  }
  const field = (label,key,min,max,extra='')=>`<label>${label}${extra}<input type="number" data-setting="${key}" min="${min}" max="${max}" required step="1" inputmode="numeric" value="${Number.isFinite(draft[key])?draft[key]:''}"></label>`
  return frame('游戏设置', `<div class="tabs">
    <button class="${personal?'':'chosen'}" data-do="new-tab">新牌局</button>
    <button class="${personal?'chosen':''}" data-do="prefs-tab">游戏偏好</button>
    <button data-do="save-home">存档管理</button>
  </div>
  <div class="scroll">${personal?`
    ${pref('出牌速度','speed',[['slow','慢速'],['normal','标准'],['fast','快速']])}
    ${pref('游戏音效','sound',[[false,'关闭'],[true,'开启']])}
    ${pref('牌面花色','fourColor',[[false,'经典双色'],[true,'四色']])}
    ${pref('牌桌 HUD','hud',[[false,'关闭'],[true,'开启']])}
    ${row('桌布','felt',prefs.felt||'auto',[['auto','默认'],['jade','翡翠'],['blue','深海'],['wine','酒红']],'prefs')}
    ${row('牌背','back',prefs.back||'blue',[['blue','藏蓝'],['wine','绯红'],['black','黑金']],'prefs')}
    <div class="skin-row">${Array.from({length:8},(_,i)=>`<button data-do="option" data-key="heroAvatar" data-group="prefs" data-value="${i}" title="选择头像 ${i+1}" aria-pressed="${(prefs.heroAvatar||0)===i}">${portrait(i)}</button>`).join('')}</div>
    <p class="note">HUD 显示累计手数、V（主动入池率）、P（翻前加注率）、3B（再加注率）。点击头像查看详细数据。</p>
    <p class="note">偏好立即生效，自动保存在本机。切换玩法或人数请选「新牌局」。</p>
    <p class="note">德州扑克 · v${document.querySelector('meta[name=application-version]').content}</p>
    `:`
    <div class="mode-select">${Object.entries(modeName).map(([key,n])=>`<button class="${draft.mode===key?'chosen':''}" data-do="option" data-group="game" data-key="mode" data-value='"${key}"' aria-pressed="${draft.mode===key}">${icon(modeIcon(key))}${n}</button>`).join('')}</div>
    <p class="mode-copy">${description[draft.mode]}</p>
    ${opt('总人数','seats',[2,3,4,5,6,7,8].map(n=>[n,n]))}
    ${opt('对手难度','difficulty',[['easy','休闲'],['normal','标准'],['hard','挑战']])}
    ${draft.mode==='cash'?'':opt('盲注规则','escalating',[[false,'固定盲注'],[true,'每 8 手升盲']])}
    <div class="custom-game">
    ${field('起始筹码','startingStack',1,99999)}
    ${field('小盲','smallBlind',1,1000,'<small>大盲 <b id="bb-display">'+(draft.smallBlind*2||'—')+'</b></small>')}
    ${field('每人前注','ante',0,draft.smallBlind*2||2000,'<small>不超过大盲</small>')}
    ${byOrbit(draft.mode)?field('圈数','orbitLimit',1,50,'<small>1 – 50</small>'):''}
    </div>
    ${draft.mode==='squid'?opt('每只赏金','bounty',[1,2,5].map(n=>[n,n+' BB'])):''}
    ${draft.mode==='bomb'?opt('每人底注','bombBB',[2,5,10].map(n=>[n,n+' BB'])):''}
    ${draft.mode!=='bomb'&&draft.seats>2?opt('抓盲','straddle',[[false,'关闭'],[true,'枪口位 2 BB']]):''}
    ${draft.mode!=='double'?opt('全下发牌','runTwice',[[false,'发一次'],[true,'发两次']]):''}
    <p class="note">BB 代表一个大盲。${draft.mode==='squid'?'每批开始时确定单价，未发完的批次不结算。':draft.mode==='cash'?'现金桌使用固定盲注。':'各模式的规则可在牌型指南中查看。'}</p>
    `}
    </div><div class="panel-actions">${personal?'':`<button class="soft" data-do="close">取消</button>`}
    <button class="action gold" data-do="${personal?'close':'restart'}">${personal?'返回牌桌':'开始新牌局'}</button></div>`,'settings','settings')
}
export function restart(draft) {
  return frame('重新开局', `<div class="scroll"><p>本场将结束，已经结算的成绩保留在战绩中心。新牌局为 ${draft.seats} 人${modeName[draft.mode]}${byOrbit(draft.mode)?'，共 '+draft.orbitLimit+' 圈':''}，每人 ${fmt(draft.startingStack)} 筹码。${draft.mode==='bomb'?'底注 '+draft.bombBB+' BB':'初始盲注 '+draft.smallBlind+' / '+2*draft.smallBlind}，每人前注 ${draft.ante}。${draft.mode==='squid'?'每只赏金 '+draft.bounty+' 个大盲。':''}${draft.straddle?'开启抓盲。':''}${draft.runTwice?'全下发两次。':''}</p></div>
    <div class="panel-actions"><button class="soft" data-do="new-tab">取消</button>
    <button class="action gold" data-do="confirm">确认开局</button></div>`,'confirm','refresh')
}

function bounties(g,s) {
  return `<h4>第 ${s.round} 批赏金 · 每只 ${fmt(s.unit)}</h4>${s.delta.every(n=>!n)?'<p>本批无需收付赏金</p>':s.delta.map((v,id)=>v?`<div><b>${nameOf(g,id)}</b><span>${s.counts[id]} 只</span><strong class="${v>0?'plus':''}">${signed(v)}</strong></div>`:'').join('')}`
}
export function ranking({game:g,options}) {
  const over = ended(g), fish = g.squid, rows = standings(g)
  const mine = rows.find(p=>p.id===0)
  const summary = over ? finalTitle(g) : '你目前排名第 '+mine.rank
  const isPaid=fish?.remaining===0
  return frame(over?'最终排名':'本场排名',`<div class="scroll">
    <div class="place">${icon('trophy')}${summary}</div>
    <p class="rank-info">${modeName[g.mode]} · ${byOrbit(g.mode)?'第 '+g.orbit+' / '+g.orbitLimit+' 圈 · ':''}第 ${g.handNo} 手${g.cash?' · 按净额排名':!g.result?' · 按手前筹码':''}</p>
    ${fish?`<div class="fish-round">${icon('squid')} 第 ${fish.round} 批　${isPaid?'赏金已结算':over?'未发完，免付赏金':'还剩 '+fish.remaining+' / '+fish.total+' 只'}　${fmt(fish.unit)} / 只</div>`:''}
    <div class="leaderboard ${g.cash?'buy-ins':''}">
    <div><b>名次</b><span>牌手</span>${fish?'<span>鱿鱼</span>':g.hunter?'<span>悬赏</span>':g.cash?'<span>买入</span>':''}<span>筹码</span><span>净额</span></div>
    ${rows.map(p=>{
      const net=p.net??p.stack-options.startingStack
      return `<div class="${p.id===0?'my-row':''}"><b>${p.rank}</b><span>${avatar(p.id)}${p.name}</span>${fish?`<span>${p.bustedAt && g.players[p.id].out?'—':fish.counts[p.id]}</span>`:g.hunter?'<span>'+p.points+'</span>':g.cash?'<span>'+fmt(p.buyIn)+'</span>':''}<span>${p.stack||g.cash?fmt(p.stack):'出局'}</span><span class="${net>0?'plus':''}">${signed(net)}</span></div>`
    }).join('')}
    </div>
    ${isPaid?`<div class="log">${bounties(g,g.result.squid)}</div>`:''}
    ${fish&&!isPaid&&!over?'<p class="note">独赢主池抓一只，可重复拿。发完后没有鱿鱼的人向持有者按只付赏金。</p>':''}
    ${over?'<button class="soft open-history" data-do="re-report">查看赛后报告</button>':''}
    </div><div class="panel-actions"><button class="soft" data-do="profile" data-id="0">${icon('graph')}我的战绩</button>
    <button class="action gold" data-do="${over?'new':'close'}">${over?'新牌局':'返回牌桌'}</button></div>`,'ranking','trophy')
}
const styleTexts = [
  '精选起手牌，入池后常用加注争取主动。',
  '愿意尝试各类起手牌，经常跟注看下一张。',
  '根据位置和底池灵活选择跟注、加注或弃牌。',
  '出手频繁，喜欢加注施压，偶尔会用弱牌诈唬。',
  '偏爱强牌，面对大额下注时更容易弃牌。',
  '善用靠后的位置偷盲，能在跟注和加注之间灵活切换。',
  '常用跟注隐藏实力，偶尔会突然反加。',
]
const difficultyNames = { easy:'休闲', normal:'标准', hard:'挑战' }
function chipTrend(game,past,id) {
  // Work backwards from the last settled stack. Still-live bets in the
  // current hand don't count as a loss.
  const p = game.players[id]
  const history = (game.result ? [game,...past] : past).slice(0,40)
  if (!history.length) return ''
  const values = [p.stack + (game.result ? 0 : p.committed)]
  for (const h of history) values.push(values[values.length-1] - net(h,id) - (h.result.rebuys?.find(e=>e.player===id)?.amount||0))
  values.reverse()
  const top = Math.max(...values), bottom = Math.min(...values)
  const points = values.map((v,i)=>[
    5 + 390*i/history.length,
    bottom===top ? 47 : 83 - (v-bottom)/(top-bottom)*72,
  ])
  const d = 'M'+points.map(point=>point.join(' ')).join(' L')
  const last = history[0].handNo
  const from = last-history.length
  return `<div class="trend">
    <div>筹码走势 <span>最高 ${fmt(top)}　最低 ${fmt(bottom)}</span></div>
    <svg viewBox="0 0 400 96" aria-label="最近 ${history.length} 手的筹码变化" role="img">
      <defs><linearGradient id="chart" x1="0" x2="0" y2="1">
        <stop stop-color="#53deb1" stop-opacity=".33"/><stop offset="1" stop-color="#53deb1" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="M5 11H395 M5 47H395 M5 83H395" stroke="#b7d6ca32" stroke-dasharray="4 4"/>
      <path d="${d}V94H5Z" fill="url(#chart)"/>
      <path d="${d}" fill="none" stroke="#70e4bd" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="395" cy="${points[points.length-1][1]}" r="4" fill="#c0ffe9"/>
    </svg>
    <div><span>${from?'第 '+from+' 手':'开局'}　${fmt(values[0])}</span><span>第 ${last} 手　${fmt(values[values.length-1])}</span></div>
    </div>`
}
export function profile({game:g,stats,options,past,book},id) {
  const player = g.players[id]
  const {played,won,biggest} = stats[id]
  const balance = player.stack + (g.result?0:player.committed) - (g.cash?.buyIns[id]??options.startingStack)
  const finished = !id && ended(g)
  const ranking = standings(g).find(p=>p.id===id).rank
  return frame(id?'对手资料':'我的战绩', `<div class="scroll">
    ${finished?`<div class="place">${icon('trophy')}本场第 ${ranking} 名</div>`:''}
    <div class="player-line">${avatar(id)}<div><h3>${player.name}</h3>
    <span>${id?botStyle(id):'本场牌局'} · ${difficultyNames[options.difficulty]}难度</span></div>
    <strong>${coin}${fmt(player.stack)}</strong></div>
    <p>${id?styleTexts[id-1]:`${options.seats} 人桌，每人起始 ${fmt(options.startingStack)} 筹码，${options.escalating?'每 8 手升一次盲注':'固定盲注'}。`}</p>
    ${g.cash?'<p>累计买入 '+fmt(g.cash.buyIns[id])+'</p>':g.hunter?'<p>悬赏积分 '+g.hunter.points[id]+'</p>':''}
    <div class="stats">${[['已完成',played+' 手'],['获胜',won+' 手'],['累计净额',signed(balance)],['单手最高净赢',fmt(biggest)]].map(([k,v])=>`<span>${k}<b>${v}</b></span>`).join('')}</div>
    <h3 class="sample-head">累计数据 · ${book.career.totals[id].hands} 手</h3>
    ${metricGrid(book.career.totals[id])}
    ${chipTrend(g,past,id)}
    ${!id?`<button class="soft open-history" data-do="stats">${icon('graph')}战绩中心</button>`:''}
    ${!id?`<button class="soft open-history" data-do="ranking">${icon('trophy')}查看本场排名</button>`:''}
    </div>`,'profile','graph')
}
export function record(hand) {
  const {result:r,players,history,dealer,smallBlind,bigBlind} = hand
  const rows = history.map(e => e.type==='deal'
    ? `<h4>${streetName[e.street]} ${mini(e.cards)}${e.cards2?mini(e.cards2):''}</h4>`
    : `<div><b>${nameOf(hand,e.player)}</b><span>${actionName[e.type]}${e.type==='raise'?'至':''}${e.allIn?' · 全下':''}</span><strong>${e.amount?fmt(e.type==='raise'?e.to:e.amount):''}</strong></div>`).join('')
  const show = players.filter(p=>p.cards.length)
  return `<div class="log">
    ${r?`<button data-do="re-open" class="soft replay-cta" data-hand="${hand.handNo}">${icon('history')}逐步复盘${icon('arrow')}</button>`:''}
    <p>${hand.orbit && hand.mode!=='knockout'?'第 '+hand.orbit+' 圈 · ':''}庄家 ${nameOf(hand,dealer)} · 盲注 ${fmt(smallBlind)} / ${fmt(bigBlind)}</p>
    ${r?.squid?`<p class="plus">${r.squid.winner===null?'主池平分，未发鱿鱼':nameOf(hand,r.squid.winner)+'抓到 1 只鱿鱼'} · 剩 ${r.squid.remaining} 只</p>${!r.squid.remaining?bounties(hand,r.squid):''}`:''}
    ${hand.board.length ? `<div><b>${hand.board2?'A 面':'公共牌'}</b>${mini(hand.board)}</div>` : ''}
    ${hand.board2?.length ? `<div><b>B 面</b>${mini(hand.board2)}</div>` : ''}
    ${show.map(p=>`<div><b>${p.name}</b>${mini(p.cards)}<span>${p.folded?'已弃牌':[r?.hands[p.id]?.name,r?.hands2?.[p.id]?.name].filter(Boolean).join(' / ')}</span></div>`).join('')}
    ${r?.showdown?[r.hands,r.hands2].filter(Boolean).map((hands,k)=>`<h4>${r.hands2?'AB'[k]+' 面 · ':''}最佳五张</h4>${show.filter(p=>hands[p.id]).map(p=>{
      const won=r.pots.some(pot=>(pot.boards?.[k]||pot).winners.includes(p.id))
      return `<div class="${won?'leader':''}"><b>${p.name}</b>${mini(hands[p.id].best)}${won?icon('trophy'):''}</div>`
    }).join('')}`).join(''):''}
    ${r?.hunter?.awards.map(a=>`<h4>${nameOf(hand,a.busted)} 出局 · 悬赏积分</h4>${a.shares.map(s=>`<div><b>${nameOf(hand,s.id)}</b><strong>+${s.points}</strong></div>`).join('')}`).join('')||''}
    ${r?.rebuys?.map(e=>`<div><b>${nameOf(hand,e.player)}</b>补充买入<strong>${fmt(e.amount)}</strong></div>`).join('')||''}
    ${r?`<h4>结算</h4>${r.pots.map((p,i)=>(p.boards||[p]).map((lane,j)=>`<div><b>${i?'边池'+i:'主池'}${p.boards?' '+'AB'[j]:''}</b><span>${lane.winners.map(id=>nameOf(hand,id)).join('、')}</span><strong>${fmt(lane.amount)}</strong></div>`).join('')).join('')}
    ${r.refunds.map((v,id)=>v?`<div><b>退回</b><span>${nameOf(hand,id)}</span><strong>${fmt(v)}</strong></div>`:'').join('')}`:''}
    <h4>${hand.mode==='bomb'?'统一底注':'翻牌前'}</h4>${rows}
    </div>`
}
export function historyPanel({game,past}) {
  const hands = [snapshot(game), ...past]
  return frame('复盘中心', `<div class="tabs"><button class="chosen" data-do="history">牌局记录</button><button data-do="re-report">本场报告</button><button data-do="re-book">错题本</button></div><div class="scroll">
    <p class="note">最近 ${hands.length} 手 · 右侧为你的净输赢${game.squid?'，含赏金':''}</p>
    ${hands.map((h,i)=>`<details ${i?'data-record="'+(i-1)+'"':'open'}><summary>
    <b>第 ${h.handNo} 手</b>${h.players[0].out?'观战':mini(h.players[0].cards)}
    <strong class="${h.result&&net(h)>0?'positive':''}">${h.result?signed(net(h)):'进行中'}</strong>${icon('down')}</summary>
    ${i?'':record(h)}</details>`).join('')}</div>`,'history','history')
}

export function analysisPanel(g, strategy) {
  const {actions,model,equity,equityModel} = strategy
  const denom = n => (n>0?'+':'') + Number(n.toFixed(1)).toLocaleString('en-US')
  const method = {
    preflop:'翻前位置范围',
    'push-fold':'单挑短码 · 推弃近似均衡',
    estimate:'胜率与对手响应估计',
    showdown:equityModel==='enumerated'?'摊牌组合穷举':'摊牌抽样',
    'river-solver':'单挑河牌 · 近似 GTO 求解',
  }[model]
  const explanation = {
    'push-fold':'此模型只比较小盲按有效筹码推牌或弃牌，以及大盲的跟注或弃牌。摊牌权益来自固定抽样，未纳入小额开池或跛入。',
    preflop:'根据起手牌、位置和下注压力估算各动作的相对价值。翻前数值为经验估计，不能当作精确收益。',
    estimate:'根据可能的底牌、剩余公共牌和对手响应估计。后续各轮的下注会影响实际收益。',
    showdown:'根据假设的对手范围计算跟注后可获得的底池份额。平局按分得的比例计入，已投入的筹码视作沉没成本。',
    'river-solver':'在假设的双方持牌范围和有限下注尺度下近似求解。所列频率仅适用于当前两人河牌局面。',
  }[model]
  const me=g.players[0]
  function label(a) {
    if(a.type==='call') return '跟注 '+fmt(Math.min(g.currentBet-me.bet,me.stack))
    if(a.type!=='raise') return actionName[a.type]
    return (a.to===me.stack+me.bet?'全下 ':g.currentBet?'加注至 ':'下注 ')+fmt(a.to)
  }
  return frame('策略分析',`<div class="scroll">
    <div class="my-cards">${mini(me.cards)}<strong>${streetName[g.street]} · 底池 ${fmt(g.pot)}</strong></div>
    <p class="models">${method}${equity==null||model==='river-solver'?'':' · 摊牌权益 '+(equity*100).toFixed(1)+'%'}</p>
    ${strategy.boardEquities?.length>1?`<p>两面权益 · ${strategy.boardEquities.map((v,i)=>'AB'[i]+' '+(100*v).toFixed(1)+'%').join(' / ')}</p>`:''}
    <div class="lines"><div><span>行动</span><span>建议频率</span><span>${model==='preflop'?'相对分值':'估计 EV'}</span></div>
    ${actions.map(({action,probability,ev})=>`<div>
    <b>${label(action)}</b><span><i><i style="width:${probability*100}%"></i></i>${+(probability*100).toFixed(1)}%</span><strong class="${ev>0?'plus':''}">${denom(ev)}</strong></div>`).join('')}</div>
    ${strategy.spot?'<button class="open-history soft" data-do="range">查看 '+strategy.spot.position+' 位起手范围 '+icon('arrow')+'</button>':''}
    <p class="note">${explanation}${strategy.nextStreet?'已按 '+strategy.futureCards+' 种下一张公共牌估计'+streetName[strategy.nextStreet]+'时的应对。':''}${g.squid?(strategy.finalHand&&g.squid.remaining>1?'这是最后一手，本批无法发完，鱿鱼价值按零计算。':'已考虑独赢主池时鱿鱼的预估价值。'):''}</p>
    ${strategy.rankAware?'<p class="models">'+(strategy.protectLead?'弃牌即可锁定第一。':'末圈频率已考虑名次。')+'估值仍按筹码计算。</p>':''}
    ${strategy.readHands && !['push-fold','river-solver'].includes(model)?'<p class="note">参考对手累计 '+fmt(strategy.readHands)+' 手公开记录。小样本会降低权重。</p>':''}
    <p class="note">建议按挑战难度、均衡风格计算。${model==='preflop'?'各动作分值以弃牌为零。':'EV 表示此刻采取该动作的预期净筹码，弃牌为零。'}${model==='push-fold'?'本次使用 '+strategy.iterations+' 轮 CFR+，仅对当前简化模型求解。':''}</p>
  </div><div class="panel-actions"><button class="action gold" data-do="close">返回牌桌</button></div>`,'analysis','graph')
}

