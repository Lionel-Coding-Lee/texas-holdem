import { legalActions } from './engine.js'
import { newSession, save, load, step, startNext, ended, defaults, rebuy, cashOut } from './session.js'
import { coachStrategy } from './review.js'
import { rangeFor } from './bots.js'
import { rangeBody } from './ranges.js'
import { reviewController } from './replay-panel.js'
import { $, draw, dock, header, showAmount, place } from './table.js'
import { frame, settings, help, profile, historyPanel, restart, ranking, analysisPanel, record } from './panels.js'
import { statsBody } from './statistics.js'
import { saveController } from './save-panel.js'
import { trainingController } from './trainer-ui.js'
import { saveTraining } from './training.js'
import { unlock, play } from './audio.js'

let session = load() || newSession()
let game = session.game
let raiseTo
let timer
let toastTimer
let warned = false
let draft
let settingsTab
let simulating=false
let opener
const overlay = $('#overlay')
const reviews = reviewController(panel,()=>session)
const trainer = trainingController(panel,()=>session,toast)
const backups = saveController(panel,()=>session,applyBackup,toast,trainer.getProgress)
const modalOpen = () => !overlay.hidden
const sound = kind => { if (session.prefs.sound) play(kind) }
const clamp = (n,min,max) => Math.max(min, Math.min(n,max))
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
const isMyTurn = () => !modalOpen() && game.actor===0

function layout() {
  const root = document.documentElement
  const w = root.clientWidth, h = root.clientHeight
  const compact = w < 540 || w < h * .94
  root.classList.toggle('compact',compact)
  const stage = $('#stage')
  const height = stage.clientHeight, width = stage.clientWidth
  const unit = compact ? Math.min(width/390,height/480) : Math.min(width/1280,height/594)
  const scene = $('.scene')
  scene.style.fontSize = unit+'px'
  scene.style.width = Math.min(width,(compact?485:1480)*unit)+'px'
  scene.style.height = Math.min(height,(compact?650:742)*unit)+'px'
}
function toast(text) {
  const box = $('#toast')
  box.textContent = text
  box.classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(()=>box.classList.remove('visible'),2700)
}
function persist() {
  if (!save(session) && !warned) {
    warned = true
    toast('无法写入本机存档，关闭后进度可能丢失')
  }
}
function amount(value,typing=false) {
  if (!isMyTurn()) return
  const l = legalActions(game)
  if (!l.canRaise) return
  raiseTo = clamp(Math.round(value),l.minRaiseTo,l.maxRaiseTo)
  showAmount(game,raiseTo,typing)
}
function schedule() {
  clearTimeout(timer)
  if (modalOpen() || game.result || game.actor===0 || document.hidden) return
  const autoDeal = game.actor===null
  const delay = autoDeal ? 850 : 640 + Math.random()*440
  const speed = {fast:.34,normal:1,slow:1.7}[session.prefs.speed]
  timer = setTimeout(()=>tick(),delay*speed)
}
function refresh(fresh=false) {
  draw(session,fresh)
  dock(game,session.options.startingStack)
  if (isMyTurn()) amount(legalActions(game).minRaiseTo)
  persist()
  schedule()
}
function animateChips(from,to,delay=0) {
  if (reduced.matches || !from || !to) return
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect()
  const chip = document.createElement('span')
  chip.className = 'flying'
  chip.style.left = a.x+a.width/2+'px'
  chip.style.top = a.y+a.height/2+'px'
  const dx = b.x+b.width/2-a.x-a.width/2
  const dy = b.y+b.height/2-a.y-a.height/2
  document.body.append(chip)
  const motion = chip.animate([
    { transform:'scale(.7)',opacity:0 },
    { offset:.32, transform:`translate(${dx*.32}px,${dy*.32-16}px) scale(1.15)`,opacity:1 },
    { transform:`translate(${dx}px,${dy}px) scale(.85)`,opacity:0 }
  ],{duration:410,easing:'ease-out',delay,fill:'backwards'})
  motion.onfinish = () => chip.remove()
}
function tick(action) {
  if (modalOpen() || game.result || (game.actor===0 && !action)) return
  const actor = game.actor
  // Sweep live wagers in before clearing the street's DOM.
  if (actor===null) document.querySelectorAll('.wager .chips').forEach((stack,i)=>{
    animateChips(stack,$('#pot'),i*24)
  })
  step(session,action)
  refresh()
  const seat = n=>$(n===0?'#hero':'.seat.pos-'+place(game,n))
  if (game.result) {
    sound(game.result.winners.includes(0)?'win':'call')
    for (const winner of game.result.winners) {
      for(let i=0;i<3;i++) animateChips($('#pot'),seat(winner),175+i*65)
    }
  } else if (actor===null) sound('deal')
  else {
    const move = game.history.slice(-1)[0]
    sound(move.type)
    if (move.amount) animateChips(seat(actor),$('.wager.pos-'+place(game,actor)))
  }
  if (game.actor===0) sound('turn')
}
function skip() {
  clearTimeout(timer)
  while (!game.result && game.actor!==0) step(session)
  refresh()
  sound(game.result?.winners.includes(0)?'win':'deal')
}

function simulateRest() {
  if (!game.result || game.players[0].stack || ended(game)) return
  simulating=true
  const run = () => {
    if (!simulating) return
    const started=performance.now()
    // Only advance completed hands. Every checkpoint can be resumed on the table.
    do {
      if (!startNext(session)) break
      while (!game.result && game.actor!==0) step(session)
    } while (game.result && !ended(game) && performance.now()-started<48)
    persist()
    if (ended(game) || game.actor===0) {
      simulating=false
      refresh()
      if (ended(game)) panel(ranking(session))
      return
    }
    panel(`<section class="panel" role="dialog" aria-label="模拟比赛"><div class="scroll"><h3>模拟比赛中</h3>
      <p>第 ${game.orbit} / ${game.orbitLimit} 圈 · 已完成 ${game.handNo} 手</p></div>
      <div class="panel-actions"><button class="soft" data-do="close">停止并观战</button></div></section>`,true)
    timer=setTimeout(run,20)
  }
  run()
}

function panel(html,keep=false) {
  clearTimeout(timer)
  $('#toast').classList.remove('visible')
  if (!modalOpen()) opener = document.activeElement
  const y = keep ? $('.scroll')?.scrollTop : 0
  overlay.innerHTML = html
  overlay.hidden = false
  if (keep) $('.panel').style.animation='none'
  $('.panel [data-do="close"]').focus({preventScroll:true})
  $('#game').setAttribute('aria-hidden','true')
  if (y && $('.scroll')) $('.scroll').scrollTop = y
}
function close(continuePlay=true) {
  reviews.cancel()
  overlay.hidden = true
  overlay.innerHTML = ''
  $('#game').removeAttribute('aria-hidden')
  opener?.focus({preventScroll:true})
  if (simulating) {
    simulating=false
    refresh()
    return
  }
  if (continuePlay) schedule()
}
function reset(options) {
  close(false)
  session = newSession(options,session.prefs,session)
  game = session.game
  refresh(true)
  sound('deal')
}
function applyBackup({session:restored,training}) {
  if(!save(restored)) throw Error('本地空间不足，未替换当前进度。')
  if (training && !saveTraining(training)) {
    save(session)
    throw Error('训练记录无法写入，已取消载入。')
  }
  if (training) trainer.setProgress(training)
  close(false)
  session=restored
  game=session.game
  refresh(true)
  toast('已载入第 '+game.handNo+' 手')
}
async function fullscreen() {
  try {
    if (window.webkit?.messageHandlers?.toggleFullScreen) window.webkit.messageHandlers.toggleFullScreen.postMessage(null)
    else if (document.fullscreenElement) await document.exitFullscreen()
    else if (document.webkitFullscreenElement) document.webkitExitFullscreen()
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen()
    else document.documentElement.webkitRequestFullscreen()
  } catch { toast('当前环境无法切换全屏') }
}
let statsTab='overall', handKey=''
function statistics(keep=false) {
  panel(frame('战绩中心',statsBody(session,statsTab,handKey),'statistics','graph'),keep)
}
function handle(cmd,data={}) {
  if(cmd.startsWith('train-')) return trainer.command(cmd,data)
  if (cmd.startsWith('save-')) return backups.command(cmd,data)
  if (cmd.startsWith('re-')) return reviews.command(cmd,data)
  switch (cmd) {
    case 'stats': statsTab='overall'; handKey=''; return statistics()
    case 'stats-tab': statsTab=data.id; return statistics()
    case 'starting': handKey=data.id; return statistics(true)
    case 'hud':
      session.prefs.hud=!session.prefs.hud
      draw(session)
      persist()
      return statistics(true)
    case 'analysis':
      if(game.actor===0) return panel(analysisPanel(game,coachStrategy(game)))
      return
    case 'range': {
      const grid=rangeFor(game,0)
      if (grid) panel(frame('翻前范围',rangeBody(game,grid,data.id),'statistics range-view','cards'),!!data.id)
      return
    }
    case 'ranking': return panel(ranking(session))
    case 'to-end': return simulateRest()
    case 'rebuy': {
      const gap=session.options.startingStack-game.players[0].stack
      if(rebuy(session)) {
        refresh()
        sound('call')
        toast('补充 '+gap+' 筹码，累计买入 '+game.cash.buyIns[0])
      }
      return
    }
    case 'cash-out':
      if(cashOut(session)) { refresh();panel(ranking(session)) }
      return
    case 'sound':
      session.prefs.sound = !session.prefs.sound
      header(session)
      persist()
      sound('check')
      return
    case 'full': return fullscreen()
    case 'help': return panel(help(false,game.mode))
    case 'rules': return panel(help(true,game.mode))
    case 'history': reviews.cancel(); return panel(historyPanel(session))
    case 'profile': return panel(profile(session, +data.id))
    case 'settings':
    case 'new':
      draft = session.legacy ? {...defaults,difficulty:session.options.difficulty} : {...session.options}
      settingsTab = cmd==='new'?'new':'prefs'
      return panel(settings(session,draft,settingsTab))
    case 'new-tab':
    case 'prefs-tab':
      settingsTab = cmd==='new-tab'?'new':'prefs'
      return panel(settings(session,draft,settingsTab),true)
    case 'option': {
      const target = data.group==='prefs' ? session.prefs : draft
      target[data.key] = JSON.parse(data.value)
      if (data.key==='mode') {
        draft.escalating=['knockout','hunter'].includes(draft.mode)
        if (draft.mode==='double') draft.runTwice=false
        if (draft.mode==='bomb') draft.straddle=false
        if (['knockout','hunter','cash'].includes(draft.mode)) draft.orbitLimit=defaults.orbitLimit
      }
      if(data.key==='seats' && draft.seats===2) draft.straddle=false
      persist()
      draw(session)
      panel(settings(session,draft,settingsTab),true)
      $('[data-key="'+data.key+'"].chosen')?.focus({preventScroll:true})
      if (data.key==='sound') sound('check')
      return
    }
    case 'restart': {
      for(const input of overlay.querySelectorAll('[data-setting]')) {
        if (!input.reportValidity()) return
      }
      return panel(restart(draft))
    }
    case 'confirm': return reset(draft)
    case 'close': return close()
    case 'again': if (ended(game)) reset(session.legacy?defaults:session.options); return
    case 'skip': return skip()
    case 'next':
      if (startNext(session)) {
        refresh(true)
        sound('deal')
      }
      return
  }
  if (!isMyTurn()) return
  const legal = legalActions(game)
  switch (cmd) {
    case 'fold': if (legal.canFold) tick({type:'fold'}); break
    case 'call': tick({type: legal.canCheck ? 'check' : 'call'}); break
    case 'raise': if (legal.canRaise) tick({type:'raise', to:raiseTo}); break
    case 'set': amount(+data.value); break
    case 'more': amount(raiseTo + game.smallBlind); break
    case 'less': amount(raiseTo - game.smallBlind); break
  }
}
// Only build SVG card faces for hands the player actually inspects.
overlay.addEventListener('toggle',e=>{
  const item = e.target
  if (!item.open || item.dataset.record===undefined) return
  item.insertAdjacentHTML('beforeend',record(session.past[Number(item.dataset.record)]))
  delete item.dataset.record
},true)
document.addEventListener('pointerdown',unlock)
overlay.addEventListener('change',e=>{
  if (e.target.tagName==='SELECT' && e.target.dataset.train) return trainer.select(e.target.dataset.train,e.target.value)
  if (e.target.id==='save-file') return backups.file(e.target)
  if (e.target.id==='replay-step') reviews.command('re-jump',{at:+e.target.value})
})
document.addEventListener('click', e=>{
  if (e.target===overlay) return close()
  const b = e.target.closest('[data-do]')
  if (!b || b.disabled || (modalOpen() && !overlay.contains(b))) return
  handle(b.dataset.do,b.dataset)
})
document.addEventListener('input',e=>{
  const el = e.target
  if (el.tagName==='INPUT' && el.dataset.train) return trainer.update(el.dataset.train,el.valueAsNumber)
  if (el.dataset.setting && modalOpen()) {
    draft[el.dataset.setting] = el.valueAsNumber
    const big = draft.smallBlind*2
    $('#bb-display').textContent = Number.isFinite(big)?big:'—'
    $('[data-setting=ante]').max = Number.isFinite(big)?big:2000
    if ($('#orbit-count')) $('#orbit-count').textContent = Number.isFinite(draft.orbitLimit)?draft.orbitLimit*draft.seats:'—'
    return
  }
  if (!isMyTurn()) return
  if (el.id==='range') {
    const {minRaiseTo:min,maxRaiseTo:max} = legalActions(game)
    amount(min + (max-min)*(+el.value/1000)**2)
  } else if (el.id==='amount') {
    el.value = el.value.replace(/\D/g,'')
    if (el.value) amount(+el.value,true)
  }
})
document.addEventListener('focusin',e=>{ if(e.target.id==='amount') e.target.select() })
document.addEventListener('focusout',e=>{ if(e.target.id==='amount') amount(raiseTo) })
document.addEventListener('keydown',e=>{
  unlock()
  if (e.altKey || e.metaKey || e.ctrlKey) return
  if (modalOpen()) {
    if (e.key==='Escape') close()
    if (e.key==='Tab') {
      const choices = overlay.querySelectorAll('button:not(:disabled),input:not(:disabled),summary')
      const first = choices[0], last = choices[choices.length-1]
      if (e.shiftKey && document.activeElement===first) { last.focus(); e.preventDefault() }
      if (!e.shiftKey && document.activeElement===last) { first.focus(); e.preventDefault() }
    }
    return
  }
  if (e.target.id==='amount') {
    if (e.key==='Enter'||e.key==='Escape') e.target.blur()
    return
  }
  const cmd = {f:'fold',c:'call',r:'raise',t:'train-home',arrowleft:'less',arrowright:'more',' ':'next'}[e.key.toLowerCase()]
  if (!cmd || (cmd==='next' && (!game.result || e.target.closest('button')))) return
  e.preventDefault()
  if (!e.repeat || ['less','more'].includes(cmd)) handle(cmd)
})
for (const event of ['fullscreenchange','webkitfullscreenchange','nativefullscreenchange'])
  window.addEventListener(event,()=>header(session))
document.addEventListener('visibilitychange',schedule)
window.addEventListener('resize',layout)
new ResizeObserver(layout).observe($('#stage'))
layout()
refresh(true)
