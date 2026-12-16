import test from 'node:test'
import assert from 'node:assert/strict'
import { DECK, evaluate, score } from '../src/evaluator.js'

const hand = s => evaluate(s.split(' '))

test('底牌、公共牌与摊牌都可判型，重复牌与非法输入会被拒绝', () => {
  assert.equal(new Set(DECK).size, 52)
  assert.equal(hand('Ad Qd').name, '高牌')
  assert.equal(hand('8h 8c').name, '一对')
  assert.deepEqual(hand('5c 5s 5d').best, ['5c', '5s', '5d'])
  assert.equal(hand('3c 3s 3d 3h').name, '四条')
  assert.throws(() => hand('As As'))
  assert.throws(() => hand('As 1h'))
  assert.throws(() => hand('Ah'))
  assert.throws(() => evaluate(DECK))
})

test('按牌型与所有踢脚牌依次比较，花色不参与大小比较', () => {
  const ordered = [
    'Ac Qd Jh 9d 5c', 'Ad Qh Js 9h 6c',
    '2c 2d 5s 4s 3h', '2d 2s 6h 5s 3c', '2d 2s 6h 5s 4c',
    '4d 4s 2c 2h 3c', '4d 4s 2h 2c 5s', '4d 4s 3c 3h 2h',
    '3s 3d 3h 4c 6d', '3h 3c 3s 5h 6d',
    'As 2d 3c 4h 5d', '2d 3c 4h 5d 6s',
    'As Qs Js 9s 5s', 'Ah Qh Jh 9h 6h',
    '9h 9s 9c 2d 2s', '9h 9s 9c 3d 3s',
    '2h 2d 2s 2c 3d', '2h 2d 2s 2c Ad',
    'Ac 2c 3c 4c 5c', '2s 3s 4s 5s 6s', 'Ts Js Qs Ks As',
  ].map(s => hand(s).score)
  for (let i = 1; i < ordered.length; i++) assert.ok(ordered[i] > ordered[i - 1])
  assert.equal(hand('As Ah 5s 6s 7s').score, hand('Ad Ac 5c 6c 7h').score)
  assert.equal(hand('Jd Ts 9s Qc 8c 8s 3d').score, hand('Jd Ts 9s Qc 8c 2h 3h').score)
})

test('选择恰好五张，包括双三条、三对、公共牌四条、六张同花与 A2345', () => {
  const cases = [
    ['As Kc 2c 3c 4c 5c Ac', '同花顺', '5c 4c 3c 2c Ac'],
    ['As 2d 3h 4c 5d 6c 7s', '顺子', '7s 6c 5d 4c 3h'],
    ['Ad Qs Qd As Ah Qc 7s', '葫芦', 'Ad As Ah Qs Qd'],
    ['3d 3s 5s 5h Ac 9h 9s', '两对', '9h 9s 5s 5h Ac'],
    ['Ac Qs 4s 4h 4d 4c 7h', '四条', '4s 4h 4d 4c Ac'],
    ['9h 3h 2h Ah Ad Qh Jh', '同花', 'Ah Qh Jh 9h 3h'],
    ['9s Ad Kd Qd Jd Td 9d', '皇家同花顺', 'Ad Kd Qd Jd Td'],
  ]
  for (const [s, name, best] of cases) {
    const h = hand(s)
    assert.equal(h.name, name)
    assert.deepEqual(h.best, best.split(' '))
  }
})

test('穷举所有 2,598,960 种五张组合，核对 9 类频数及 7,462 种彼此有别的大小', () => {
  const counts = Array(9).fill(0)
  const classes = new Set()
  const cards = Array(5)
  for (let a = 0; a < 48; a++) {
    cards[0] = DECK[a]
    for (let b = a + 1; b < 49; b++) {
      cards[1] = DECK[b]
      for (let c = b + 1; c < 50; c++) {
        cards[2] = DECK[c]
        for (let d = c + 1; d < 51; d++) {
          cards[3] = DECK[d]
          for (let e = d + 1; e < 52; e++) {
            cards[4] = DECK[e]
            const value = score(cards)
            counts[value >>> 20]++
            classes.add(value)
          }
        }
      }
    }
  }
  assert.deepEqual(counts, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40])
  assert.equal(classes.size, 7462)
})

test('随机七张快速判型与枚举 21 种五张组合一致，亮出的组合与最终分数一致', () => {
  let seed = 12345678
  const deck = DECK.slice()
  for (let t = 0; t < 5000; t++) {
    for (let i = 0; i < 7; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const j = i + Math.floor((52 - i) * seed / 2 ** 32)
      const temp = deck[i]
      deck[i] = deck[j]
      deck[j] = temp
    }
    const seven = deck.slice(0, 7)
    const result = evaluate(seven)
    let high = 0
    for (let i = 0; i < 6; i++) {
      for (let j = i + 1; j < 7; j++) {
        high = Math.max(high, score(seven.filter((_, k) => k !== i && k !== j)))
      }
    }
    assert.equal(result.score, high)
    assert.equal(score(result.best), high)
    assert.equal(result.best.length, 5)
  }
})
