import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { step, newSession, startNext, ended } from '../src/session.js'
import { act, advance } from '../src/engine.js'
import { DECK } from '../src/evaluator.js'
import { webPage } from './artifacts.js'

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } :
  existsSync('/Applications/Google Chrome.app') ? { channel:'chrome' } : {})
const htmlFile = resolve(process.env.HOLDEM_TEST_PAGE || webPage)
const localOrigin = process.env.HOLDEM_TEST_ORIGIN
const testPage = localOrigin || pathToFileURL(htmlFile).href
const page = await browser.newPage({viewport:{ width:1280,height:820 }})
if (localOrigin) {
  await page.route(testPage,route=>route.fulfill({path:htmlFile,contentType:'text/html; charset=utf-8'}))
}
const failures = []
page.on('pageerror',e=>failures.push(String(e)))
page.on('request',r=>{ if (r.url()!==localOrigin && /^https?:/.test(r.url())) failures.push('Unexpected network request: '+r.url()) })
page.setDefaultTimeout(10000)
const cmd = what => page.locator('[data-do="'+what+'"]').first()
const click = what => cmd(what).click()
const state = () => page.evaluate(()=>JSON.parse(localStorage.getItem('holdem.single.v1')))
const snap = async name=>{
  if (!process.env.CAPTURE) return
  mkdirSync('build',{recursive:true})
  await page.waitForTimeout(280)
  await page.screenshot({path:'build/'+name+'.png', animations:'disabled'})
}
async function setState(data) {
  await page.evaluate(saved => localStorage.setItem('holdem.single.v1',JSON.stringify(saved)),data)
  await page.reload()
  await page.locator('#hero').waitFor()
  assert.deepEqual(await state(),data)
}
const noClipping = async () => assert.deepEqual(await page.evaluate(()=>{
  return [...document.querySelectorAll('#game button, #board, #hero, #amount, #range')].filter(b=>{
    const {left,right,top,bottom,width,height} = b.getBoundingClientRect()
    return width && height && (left<-.5 || top<-.5 || right>innerWidth+.5 || bottom>innerHeight+.5)
  }).map(b=>b.className)
}),[])
try {
  await page.context().setOffline(true)
  await page.goto(testPage)
  await cmd('call').waitFor()
  const first = await state()
  assert.equal(first.game.players.length,8)
  assert.equal(first.game.orbit,1)
  assert.equal(first.options.mode,'classic')
  assert.equal(first.game.actor,0)
  assert.equal(first.game.pot,30)
  assert.equal(await page.locator('.pair .back').count(),14)
  await snap('ready')
  if (localOrigin) {
    await click('full')
    await page.waitForFunction(()=>!!document.fullscreenElement)
    await click('full')
    await page.waitForFunction(()=>!document.fullscreenElement)
  }
  await click('analysis')
  const advice = await page.locator('.lines').innerText()
  await snap('analysis')
  await click('close')
  await click('analysis')
  assert.equal(await page.locator('.lines').innerText(),advice)
  await click('close')
  assert.deepEqual(await state(),first)
  await click('help')
  assert.equal(await page.locator('.ranks li').count(),10)
  await snap('help')
  await click('rules')
  await page.keyboard.press('Escape')
  await page.locator('.seat.pos-3').click()
  await snap('profile')
  await click('close')
  await click('settings')
  await snap('settings')
  await page.locator('[data-key=speed]').last().click()
  await page.locator('[data-key=sound]').first().click()
  await click('close')
  await page.locator('[data-do=set]').nth(1).click()
  assert.equal(await page.locator('#amount').inputValue(),'60')
  await click('more')
  assert.equal(await page.locator('#amount').inputValue(),'70')
  await page.locator('#amount').fill('188')
  await page.locator('#amount').press('Enter')
  assert.equal(await page.locator('#raise').innerText(),'188')
  await click('raise')
  const afterRaise = await state()
  assert.equal(afterRaise.game.players[0].bet,188)
  await click('history')
  const paused = await state()
  await page.waitForTimeout(620)
  assert.deepEqual(await state(),paused)
  await click('close')
  await page.reload()
  assert.equal((await state()).game.players[0].bet,188)
  await cmd('call').or(cmd('next')).or(cmd('again')).first().waitFor()
  if (await cmd('fold').count() && await cmd('fold').isEnabled()) {
    await page.keyboard.press('f')
    await click('skip')
  }
  // Start on the flop with eight players and call through to showdown.
  const s = newSession()
  s.prefs.sound=false
  s.prefs.speed='fast'
  while (s.game.actor!==null) act(s.game,{type:s.game.actor===s.game.bb?'check':'call'})
  advance(s.game)
  while (s.game.actor!==0) act(s.game,{type:'check'})
  await setState(s)
  assert.equal(await cmd('fold').isEnabled(),false)
  assert.equal(await page.locator('#board .card').count(),3)
  await snap('flop')
  await page.keyboard.press('c')
  await snap('thinking')
  for (let n=0;n<40;n++) {
    await cmd('call').or(cmd('skip')).or(cmd('next')).or(cmd('again')).first().waitFor()
    const saved = await state()
    if (saved.game.result) break
    await click(saved.game.actor===0?'call':'skip')
  }
  const showdown = await state()
  assert.equal(showdown.game.result.showdown,true)
  assert.equal(showdown.game.board.length,5)
  await snap('showdown')
  await click('history')
  assert.ok(await page.locator('.log').first().innerText().then(t=>t.includes('结算')))
  await snap('log')
  await click('close')
  if (await cmd('next').count()) {
    await click('next')
    assert.equal((await state()).game.handNo,2)
  } else await click('again')
  await click('new')
  await page.locator('[data-key=seats]').first().click()
  await click('restart')
  await click('confirm')
  assert.equal((await state()).game.players.length,2)
  await page.locator('[data-do=set]').last().click()
  assert.equal(await page.locator('#amount').inputValue(),'2000')
  await click('raise')
  await click('skip')
  assert.ok((await state()).game.result)
  const duel = newSession({seats:2})
  const order=['Qh','Ks','9h','6c','Qs','4d','Qd','2s']
  duel.game.players[0].cards=['4h','3c']
  duel.game.players[1].cards=['As','Jc']
  duel.game.deck=DECK.filter(c=>!order.includes(c) && !duel.game.players.some(p=>p.cards.includes(c))).concat(order.reverse())
  act(duel.game,{type:'call'})
  act(duel.game,{type:'check'})
  for(let i=0;i<3;i++){
    advance(duel.game)
    act(duel.game,{type:'check'})
    if(i<2) act(duel.game,{type:'check'})
  }
  await setState(duel)
  await click('analysis')
  assert.match(await page.locator('.models').innerText(),/单挑河牌/)
  await snap('solver')
  await click('close')
  await setState(first)
  await click('new')
  await page.locator('[data-key=mode]').nth(1).click()
  await page.locator('[data-key=bounty]').nth(1).click()
  await snap('modes')
  await click('restart')
  await click('confirm')
  assert.equal((await state()).game.squid.remaining,7)
  assert.equal((await state()).game.squid.unit,40)
  await snap('squid')
  await page.reload()
  await click('ranking')
  assert.equal(await page.locator('.leaderboard .portrait').count(),8)
  await click('close')
  // Last token of a batch. Pot and bounty payments must stay distinct.
  const shoal = newSession({mode:'squid'})
  for(let n=0;n<7;n++){
    while (shoal.game.actor!==null) act(shoal.game,{type:'fold'})
    step(shoal)
    if(n!==6) startNext(shoal)
  }
  await setState(shoal)
  await page.locator('.result [data-do=ranking]').click()
  assert.ok(await page.locator('.ranking .log').innerText().then(t=>t.includes('赏金')))
  const badge = await page.locator('.leaderboard .portrait').first().boundingBox()
  assert.ok(Math.abs(badge.width - badge.height)<1)
  await snap('bounties')
  await click('close')
  await click('next')
  assert.equal((await state()).game.squid.round,2)
  const eight = newSession()
  for(let n=1;n<=80;n++) {
    while(eight.game.actor!==null) act(eight.game,{type:'fold'})
    step(eight)
    if(n<80) assert.equal(startNext(eight),true)
  }
  await setState(eight)
  assert.equal(await cmd('next').count(),0)
  assert.match(await page.locator('.mode').innerText(),/10 \/ 10/)
  await click('history')
  assert.equal(await page.locator('details').count(),80)
  await page.locator('details summary').last().click()
  await page.locator('details').last().locator('.log').waitFor()
  await click('close')
  // The v1 save stays playable until a new match is explicitly confirmed.
  const old=newSession({seats:6,escalating:true})
  delete old.options.mode
  delete old.options.bounty
  for(const key of ['mode','orbit','pendingDealers','eliminations']) delete old.game[key]
  await page.evaluate(s=>localStorage.setItem('holdem.single.v1',JSON.stringify(s)),old)
  await page.reload()
  assert.equal((await state()).game.mode,'knockout')
  assert.equal((await state()).game.players.length,6)
  await click('new')
  assert.equal(await page.locator('[data-key=seats].chosen').innerText(),'8')
  assert.equal(await page.locator('[data-key=mode].chosen').innerText(),'经典十圈')
  await click('close')
  assert.equal((await state()).game.players.length,6)
  // Check a real end-of-match save and the player's final scorecard.
  const random = Math.random
  let seed = 7
  Math.random = () => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)
  const match = newSession()
  let busted
  while (!ended(match.game)) {
    if(!busted && match.game.result && !match.game.players[0].stack) busted=structuredClone(match)
    if (match.game.result) startNext(match)
    if (match.game.handNo>120) throw new Error('Match did not finish')
    step(match,{type:match.game.currentBet>match.game.players[0].bet?'call':'check'})
  }
  Math.random = random
  if(busted) {
    await setState(busted)
    await click('to-end')
    await page.locator('.ranking').waitFor()
    assert.ok(ended((await state()).game))
    await click('close')
  }
  await setState(match)
  await page.locator('.result [data-do=ranking]').click()
  assert.equal(await page.locator('.leaderboard .portrait').count(),8)
  await snap('final')
  await page.locator('.panel [data-do=profile]').click()
  assert.equal(await page.locator('.place').count(),1)
  assert.equal(await page.locator('.trend').count(),1)
  await snap('score')
  await click('close')
  await click('again')
  assert.equal((await state()).game.handNo,1)
  await setState(first)
  for (const [width,height] of [[1920,1080],[1280,820],[860,620],[768,1024],[414,896],[390,844],[360,730],[320,568],[667,375]]) {
    await page.setViewportSize({width,height})
    await page.waitForTimeout(120)
    await noClipping()
  }
  await page.setViewportSize({width:390,height:844})
  await click('new')
  await page.locator('[data-key=mode]').nth(1).click()
  await snap('phone-settings')
  await click('close')
  await click('help')
  await snap('phone-help')
  await click('close')
  await setState(showdown)
  await noClipping()
  await snap('phone-result')
  await setState(shoal)
  await snap('phone-squid')
  await click('ranking')
  await snap('phone-rank')
  await click('close')
  await setState(first)
  await click('fold')
  await click('skip')
  assert.ok((await state()).game.result)
  assert.deepEqual(failures,[])
  console.log('离线界面和牌局流程测试通过。')
} catch (error) {
  console.error('UI errors',failures)
  await snap('failure')
  throw error
} finally {
  await browser.close()
}
