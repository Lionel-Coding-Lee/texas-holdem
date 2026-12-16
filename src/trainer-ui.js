import {card,cardLabel,icon} from './art.js'
import {fmt,streetName,actionName} from './table.js'
import {frame} from './panels.js'
import { trainingPresets, trainingTopics, trainingPositions, trainingPlan, trainingDecision,
  nextTraining, gradeTraining, recordTraining, loadTraining, saveTraining } from './training.js'

const numBoard={preflop:0,flop:3,turn:4,river:5}
const pct=p=>Math.round(p*100)+'%'
const average=p=>p?.scored?Math.round(p.scoreSum/p.scored):'—'
const select=(name,label,choices,value)=>`<label>${label}<select data-train="${name}">
  ${choices.map(([n,l])=>`<option value="${n}" ${value===n?'selected':''}>${l}</option>`).join('')}</select></label>`
const field=(key,title,value)=>`<label>${title}<input type="number" inputmode="numeric" required min="0" max="10000000" step="1" data-train="${key}" value="${Number.isFinite(value)?value:''}"></label>`
const cardRow=cards=>cards.map(c=>card(c)).join('')
const button=(key,text,extra='',style='soft')=>`<button class="${style}" data-do="train-${key}" ${extra}>${text}</button>`

function overview(progress,suggestions) {
  const played=trainingPresets.filter(p=>progress.byId[p.id]?.scored).length
  return `<div class="training-summary">
    <div>题库进度 <b>${played} / ${trainingPresets.length}</b></div>
    <div>已练习 <b>${fmt(progress.attempts)} 次</b></div>
    <div>平均分 <b>${average(progress)}</b></div>
    <div>达标率 <b>${progress.scored?pct(progress.correct/progress.scored):'—'}</b></div>
    <i><i style="width:${pct(played/trainingPresets.length)}"></i></i>
  </div>
  <h3>AI 教练建议</h3>
  ${suggestions.map((plan,i)=>`<section class="lesson">
    <div><b>${plan.title}</b>${button('plan','去练习 '+icon('arrow'),'data-id="'+i+'"')}</div>
    <p>${plan.evidence}</p><small>${plan.advice}</small>
  </section>`).join('')}
  <p class="note">教练在本机根据实战统计、错题和练习记录推荐题目。95 分及以上计为达标。训练不扣筹码，也不计入牌桌战绩。</p>`
}

function exerciseList(progress,filters) {
  const stages=Object.entries(streetName)
  const pool=trainingPresets.filter(p=>(!filters.topic||filters.topic===p.topic)&&(!filters.street||filters.street===p.street))
  return `<div class="training-form">
    ${select('topic','主题',[['','全部主题'],...trainingTopics.map(k=>[k,k])],filters.topic)}
    ${select('street','阶段',[['','全部阶段'],...stages],filters.street)}
    </div>
    ${pool.map(p=>`<button class="practice-row" data-do="train-start" data-id="${p.id}">
      <span class="mini">${cardRow(p.cards)}</span>
      <span><b>${p.title}</b><small>${streetName[p.street]} · ${p.topic} · ${p.seats} 人</small></span>
      <em>${progress.byId[p.id]?.scored?average(progress.byId[p.id])+' 分':'未练习'}</em>${icon('arrow')}
    </button>`).join('')||'<p class="empty-stat">没有匹配的题目。请换一个主题或阶段。</p>'}`
}

function editor(d,active) {
  const size=2+numBoard[d.street]
  const showCards=d.layout.slice(0,size)
  return `<div class="training-form">
    ${select('seats','人数',[2,3,4,5,6,7,8].map(n=>[n,n+' 人']),d.seats)}
    ${select('position','我的位置',trainingPositions(d.seats).map(p=>[p,p]),d.position)}
    ${select('street','决策阶段',Object.entries(streetName),d.street)}
    ${field('bigBlind','大盲',d.bigBlind)}
    </div>
    <div class="pick-cards">${showCards.map((c,i)=>`<button data-do="train-slot" data-id="${i}" class="${i===active?'selecting':''}" title="${i<2?'底牌':'公共牌'}">
      ${c?card(c):'<span class="card blank">'+icon('plus')+'</span>'}</button>`).join('')}</div>
    <p class="editor-step">${active<2?'选择第 '+(active+1)+' 张底牌':'选择第 '+(active-1)+' 张公共牌'} ${button('clear','清空牌面')}</p>
    <div class="card-picker">${[...'shdc'].map((suit,row)=>[...'AKQJT98765432'].map(n=>{
      const c=n+suit
      return `<button class="suit-${suit}" data-do="train-card" data-id="${c}" title="${cardLabel(c)}" aria-label="${cardLabel(c)}" ${showCards.includes(c)?'disabled':''}>${n==='T'?'10':n}<small>${'♠♥♦♣'[row]}</small></button>`
    }).join('')).join('')}</div>
    <div class="training-form amounts">
    ${field('stack','有效筹码',d.stack)}${field('pot','本轮初始底池',d.pot)}${field('facing','面对下注',d.facing)}
    </div>
    <p id="train-error" role="alert"></p>
    <p class="note">标准 52 张牌。底池不含对手本轮下注。翻前需含大小盲，面对下注填 0 表示未被加注。翻后按前位过牌、上一位下注模拟。</p>`
}

function move(d,a) {
  if (a.type==='call') return '跟注 '+fmt(d.callAmount)
  if (a.type==='raise') return (a.to===d.legal.maxRaiseTo?'全下 ':d.currentBet?'加注至 ':'下注 ')+fmt(a.to)
  return actionName[a.type]
}

function question(d,answer) {
  const actions=d.actions
  const review=answer?`<div class="judgement">
    <div class="rating ${answer.score<95?'poor':''}">${answer.score??'—'}</div><div><b>${move(d,answer.actual)} · ${answer.grade}</b>
    <small>${answer.lossBB==null?'翻前经验评分':'估计 EV 差 '+Number(answer.lossBB.toFixed(2))+' BB'}</small></div>
    ${button('retry','重试')}</div><p class="explain">${answer.reason}</p>
    <div class="lines"><div><span>行动</span><span>建议频率</span><span>${d.model==='preflop'?'相对分值':'估计 EV'}</span></div>
    ${actions.map(a=>`<div><b>${move(d,a.action)}</b><span><i><i style="width:${pct(a.probability)}"></i></i>${pct(a.probability)}</span><strong>${+(a.ev??a.points).toFixed(1)}</strong></div>`).join('')}</div>
    <p class="note">按挑战难度的候选行动评分。分析基于假设范围，未发出的牌不参与判断。</p>`:''
  return `<div class="scroll"><div class="lesson-head"><b>${d.topic} · ${streetName[d.street]}</b>${button('edit','调整情景')}</div>
    <p>${d.description||'结合位置、筹码深度和底池赔率，选择你认为最合适的行动。'}</p>
    <div class="review-felt train-felt"><div class="review-state"><b>${d.seats} 人 · ${d.position}</b><span>大盲 ${fmt(d.bigBlind)}</span><strong>底池 ${fmt(d.pot)}</strong></div>
    <div class="review-board">${cardRow(d.board)}${'<span class="card hidden-card"></span>'.repeat(5-d.board.length)}</div>
    <div class="practice-deal">${cardRow(d.cards)}</div>
    <div class="review-state"><b>有效筹码 ${fmt(d.stack)}</b><span>${d.callAmount?'需跟注 '+fmt(d.callAmount):'可过牌'}</span></div></div>
    ${review||`<p class="question">你会怎么打？</p><div class="trial-actions">${actions.map((a,i)=>button('answer',move(d,a.action),'data-id="'+i+'"')).join('')}</div>`}
    </div><div class="panel-actions">${button('home','训练首页')+button('next','下一题 '+icon('arrow'),'','action gold')}</div>`
}


export function trainingController(open,getSession,toast) {
  let config,decision,grade,plan,tab='home',progress=loadTraining()
  let filters={topic:'',street:''}, pool={}, visited=[], active=0
  let custom={seats:2,position:'BTN',street:'flop',bigBlind:20,stack:2000,pot:120,facing:60,layout:['As','Qs','Ks','8s','2d',null,null]}
  function form(keep=false) {
    const onHome=tab==='home', onList=tab==='list'
    if (onHome) plan=trainingPlan(getSession(),progress)
    const tabs=[['home','我的计划'],['list','专项题库'],['custom','情景编辑']]
    const random=onHome?'随机一题':'随机练习'
    const inner=`<div class="tabs">${tabs.map(([id,t])=>button(id,t,'',id===tab?'chosen':'')).join('')}</div>
      <div class="scroll">${onHome?overview(progress,plan):onList?exerciseList(progress,filters):editor(custom,active)}</div>
      <div class="panel-actions">${onHome?button('list','浏览题库'):button('home','返回计划')}
      ${onList&&!trainingPresets.some(matches)?button('reset-filter','清除筛选','','action gold'):button(onList||onHome?'random':'build',onList||onHome?random:'开始练习','','action gold')}</div>`
    open(frame('训练中心',inner,'training','academy'),keep)
  }
  function matches(p) {
    return (!filters.street||p.street===filters.street)&&(!filters.topic||p.topic===filters.topic)
  }
  function showQuestion() {
    open(frame(decision.title,question(decision,grade),'training study','academy'))
  }
  function start(scenario) {
    const next=trainingDecision(scenario)
    decision=next
    config=scenario
    if (next.id!=='custom') {
      visited=visited.filter(id=>id!==next.id)
      visited.push(next.id)
    }
    grade=null
    showQuestion()
  }
  function random() {
    const candidate=nextTraining({...pool,exclude:visited})
    if (candidate) start(candidate)
    else { tab='list';form() }
  }
  function select(key,value) {
    if (tab==='list') { filters[key]=value; form(true); return }
    if (key==='seats') {
      custom.seats=Number(value)
      if (!trainingPositions(custom.seats).includes(custom.position)) custom.position='BTN'
    } else custom[key]=value
    if (key==='street') {
      const nextSize=2+numBoard[value]
      custom.layout.fill(null,nextSize)
      active=Math.min(active,nextSize-1)
      if (custom.pot<custom.seats*custom.bigBlind&&value!=='preflop') custom.pot=custom.seats*custom.bigBlind
    }
    form(true)
  }
  function command(cmd,data={}) {
    try {
      switch(cmd) {
        case 'train-home':case 'train-list':case 'train-custom':
          tab=cmd.slice(6)
          return form()
        case 'train-reset-filter':filters={topic:'',street:''};return form()
        case 'train-plan':
          pool={ids:plan[+data.id].presetIds}
          return random()
        case 'train-random':pool=tab==='list'?{...filters}:{};return random()
        case 'train-start':
          pool={...filters}
          return start(trainingPresets.find(p=>p.id===data.id))
        case 'train-next':return random()
        case 'train-retry':grade=null;return showQuestion()
        case 'train-answer':
          if (grade || !decision) return
          grade=gradeTraining(decision,decision.actions[+data.id].action)
          recordTraining(progress,grade)
          if(!saveTraining(progress)) toast('训练进度仅本次有效，本机存储不可写')
          return showQuestion()
        case 'train-edit':
          custom={ ...config, layout:[...decision.cards,...decision.board,...Array(5-decision.board.length).fill(null)] }
          active=0; tab='custom'
          return form()
        case 'train-clear': active=0;custom.layout.fill(null);return form(true)
        case 'train-slot':active=+data.id;return form(true)
        case 'train-card': {
          custom.layout[active]=data.id
          const size=2+numBoard[custom.street]
          for(let n=1;n<=size;n++) {
            const next=(active+n)%size
            if (!custom.layout[next]||n===size) {active=n===size?(active+1)%size:next;break}
          }
          return form(true)
        }
        case 'train-build': {
          const {layout,...fields}=custom
          const board=layout.slice(2,2+numBoard[fields.street])
          if (layout.slice(0,2).includes(null)||board.includes(null)) throw Error('请选择全部底牌和公共牌')
          pool={}
          return start({...fields,id:'custom',cards:layout.slice(0,2),board})
        }
      }
    } catch(err) {
      const out=document.querySelector('#train-error')
      if (out) {out.textContent=err.message;out.scrollIntoView({block:'nearest'})}
      else toast(err.message)
    }
  }
  return {
    command,select,
    update:(key,n)=>{ custom[key]=n },
    getProgress:()=>progress,
    setProgress:p=>{progress=p;visited=[]},
  }
}
