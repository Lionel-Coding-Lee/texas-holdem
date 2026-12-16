import test from 'node:test'
import assert from 'node:assert/strict'
import { DECK, SHORT_DECK, deckFor, evaluate, score } from '../src/evaluator.js'

const hand = cards => evaluate(cards.split(' '), 'short')

test('短牌只包含 6 到 A，A6789 是最小顺子与最小同花顺，顺子高于三条', () => {
  assert.equal(deckFor('short'), SHORT_DECK)
  assert.equal(deckFor('double'), DECK)
  assert.equal(new Set(SHORT_DECK).size, 36)
  assert.ok(SHORT_DECK.every(card => /^[6789TJQKA][shdc]$/.test(card)))
  assert.throws(() => hand('As 5h 6c 7d 8c'))
  const wheel = hand('Ac 9c 6h 7d 8s')
  assert.equal(wheel.name, '顺子')
  assert.deepEqual(wheel.best, ['9c', '8s', '7d', '6h', 'Ac'])
  assert.ok(wheel.score > hand('As Ad Ac 6s Kd').score)
  const straight = hand('Ac 6h 7d 8s 9c Tc')
  assert.ok(straight.score > wheel.score)
  assert.deepEqual(straight.best, ['Tc', '9c', '8s', '7d', '6h'])
  assert.equal(evaluate(wheel.best).name, '高牌')
  const sf = hand('As 6s 7s 8s 9s Ks Kd')
  assert.equal(sf.name, '同花顺')
  assert.deepEqual(sf.best, ['9s', '8s', '7s', '6s', 'As'])
  assert.equal(hand('Th Jh Qh Kh Ah').name, '皇家同花顺')
})

test('短牌同花高于葫芦，标准规则不受影响，UI 牌型编号稳定', () => {
  const flush = hand('Ah Kh Qh 8h 8d 6h Js')
  const full = hand('Qc Qd Qh 8h 8d 6h Js')
  assert.deepEqual([flush.name, flush.category, full.name, full.category], ['同花', 5, '葫芦', 6])
  assert.ok(flush.score > full.score)
  assert.ok(score(flush.best) < score(full.best))
  assert.ok(hand('6s 6c 6h 6d 8s').score > flush.score)
  assert.deepEqual(flush.best, ['Ah', 'Kh', 'Qh', '8h', '6h'])
})

test('穷举 376,992 种短牌五张组合，核对九档强度频数', () => {
  const counts = Array(9).fill(0)
  const h = Array(5)
  function choose(from, depth) {
    if (depth === h.length) {
      counts[score(h, 'short') >>> 20]++
      return
    }
    for (let i = from; i <= SHORT_DECK.length - (h.length - depth); i++) {
      h[depth] = SHORT_DECK[i]
      choose(i + 1, depth + 1)
    }
  }
  choose(0, 0)
  assert.deepEqual(counts, [122400, 193536, 36288, 16128, 6120, 1728, 480, 288, 24])
})

test('5,000 组七张短牌逐一对比所有 21 种五张组合', () => {
  let seed = 94
  const deck = SHORT_DECK.slice()
  for (let trial = 0; trial < 5000; trial++) {
    for (let i = 0; i < 7; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const j = i + Math.floor((36 - i) * seed / 2 ** 32)
      const tmp = deck[j]
      deck[j] = deck[i]
      deck[i] = tmp
    }
    const cards = deck.slice(0, 7)
    let high = 0
    for (let i = 0; i < 6; i++) {
      for (let j = i + 1; j < 7; j++) {
        high = Math.max(high, score(cards.filter((_, k) => k !== i && k !== j), 'short'))
      }
    }
    const result = evaluate(cards, 'short')
    assert.equal(result.score, high)
    assert.equal(score(result.best, 'short'), high)
  }
})
