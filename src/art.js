// Small icons share the same rounded outline. Cards and chips use a fixed
// viewBox so that the faces remain sharp on a high-density screen.
const lines = {
  academy:'<path d="m2 9 10-5 10 5-10 5-10-5Zm4 2v6q6 4 12 0v-6M22 9v7"/>',
  short:'<rect x="4" y="2" width="16" height="20" rx="3"/><path d="M14 6c-3 0-5 3-5 7a3.5 3.5 0 1 0 1-2"/>',
  hunter:'<path d="M8 13 5 22l7-3 7 3-3-9"/><circle cx="12" cy="8.6" r="6.5"/><path d="m9 9 2 2 4-4"/>',
  bomb:'<path d="M3 16h18M6 20h12M12 3v9m-4-4 4 4 4-4M2 5l3 3m17-3-3 3"/>',
  double:'<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><path d="M9 3v7m6-7v7m-6 4v7m6-7v7"/>',
  squid: '<path d="M6 14C4 9 8 4 12 2c4 2 8 7 6 12-3 2-9 2-12 0ZM6 8l-3 5 3 .5M18 8l3 5-3 .5M7 15c0 4-3 2-3 5m6-4c0 3 2 4-1 6m5-6c0 3-2 4 1 6m2-7c0 4 3 2 3 5M10 11v1m4-1v1"/>',
  book: '<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14"/>',
  history: '<path d="M3 11a9 9 0 1 1 2 7M3 5v6h5M12 7v5l3.5 2"/>',
  audio: '<path d="M11 3 5 8H2v8h3l6 5V3ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="M11 3 5 8H2v8h3l6 5V3Zm5 6 6 6m0-6-6 6"/>',
  settings: '<path d="M10 2h4l.7 2.5 2 .9L19 4.3l2.7 2.8-1 2.2.8 2 2.1.7v3.6l-2.1.7-.8 2 1 2.2-2.7 2.8-2.3-1.1-2 .9L14 25h-4l-.7-1.9-2-.9L5 23.3l-2.7-2.8 1-2.2-.8-2L.4 15.6V12l2.1-.7.8-2-1-2.2L5 4.3l2.3 1.1 2-.9Z" transform="translate(1.45 .1) scale(.88)"/><circle cx="12" cy="12" r="3.5"/>',
  full: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',
  shrink: '<path d="M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  fast: '<path d="M3 5v14l9-7-9-7Zm9 0v14l9-7-9-7Z"/>',
  refresh: '<path d="M3 12a9 9 0 1 1 2 6M3 5v7h7"/>',
  cards: '<rect x="8" y="4" width="13" height="17" rx="2" transform="rotate(11 14 12)"/><path d="m6 4-2.5.5a2 2 0 0 0-1.5 2l2.5 13.3m10.2-10.3-2 2.8 1.4 3 2-2.6Z"/>',
  coins: '<ellipse cx="14" cy="6" rx="7" ry="3"/><path d="M7 6v4c0 1.7 3.1 3 7 3s7-1.3 7-3V6m0 4v4c0 1.7-3.1 3-7 3M6 11c-6 1-5 6 2 6 2 0 4-.3 5-1.2M2 14v4c0 4.2 12 4.2 12 0v-4"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  up: '<path d="m6 17 6-6 6 6M6 10l6-6 6 6"/>',
  back: '<path d="m10 5-7 7 7 7M3 12h18"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  trophy: '<path d="M7 3h10v6c0 9-10 9-10 0zm0 2H3v2q0 5 5 5m9-7h4v2q0 5-5 5m-4 4v5m-4 0h8"/>',
  graph: '<path d="M5 20v-6m7 6V4m7 16V9"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
}
export function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${lines[name]}</svg>`
}
const pips = {
  s: 'M50 2 C40 17 4 33 4 57 C4 80 31 87 46 68 C45 84 39 91 31 97 L69 97 C61 91 55 84 54 68 C69 87 96 80 96 57 C96 33 60 17 50 2Z',
  d: 'M50 0 Q68 29 92 50 Q68 71 50 100 Q32 71 8 50 Q32 29 50 0Z',
  c: 'M50 2 A23 23 0 0 1 68 40 C101 31 108 81 76 82 Q61 82 54 69 Q55 89 68 98 L32 98 Q45 89 46 69 Q39 82 24 82 C-8 81 -1 31 32 40 A23 23 0 0 1 50 2Z',
  h: 'M50 96 C46 86 3 59 3 31 C3 3 36 -5 50 20 C64 -5 97 3 97 31 C97 59 54 86 50 96Z',
}
export const logo = `<svg viewBox="0 0 100 100" class="logo" aria-hidden="true">
 <defs><linearGradient id="brass" x1=".15" y1="0" x2=".85" y2="1"><stop stop-color="#ffdd8a"/><stop offset=".4" stop-color="#fff2b9"/><stop offset="1" stop-color="#b47a2e"/></linearGradient></defs>
 <path fill="url(#brass)" fill-rule="evenodd" d="${pips.s}M50 23Q53 46 71 49Q53 52 50 73Q47 52 29 49Q47 46 50 23Z"/>
 </svg>`

export const rank = c => c[0] === 'T' ? '10' : c[0]
const suits = { h: '红桃', c: '梅花', d: '方块', s: '黑桃' }
export const cardLabel = c => suits[c[1]] + rank(c)

export function card(c, style='') {
  const suit = pips[c[1]]
  const corner = `<text x="18" y="31" text-anchor="middle" font-size="${c[0] === 'T' ? 25 : 31}" letter-spacing="-1.4" font-weight="700" font-family="Arial,Helvetica,sans-serif">${rank(c)}</text>
    <path transform="translate(8 35) scale(.2)" d="${suit}"/>`
  return `<span class="card face suit-${c[1]} ${style}" aria-label="${cardLabel(c)}" role="img"><svg viewBox="0 0 100 140" fill="currentColor">
    ${corner}<path transform="translate(24 44) scale(.52)" d="${suit}"/>
    <g transform="rotate(180 50 70)">${corner}</g>
  </svg></span>`
}
export const back = `<span class="card back" aria-hidden="true"><svg viewBox="0 0 100 140">
  <rect x="6" y="6" width="88" height="128" rx="6" fill="none" stroke="#e5bf75" stroke-width="2"/>
  <path d="M50 21 84 70 50 119 16 70Z M50 31 77 70 50 109 23 70Z" fill="#18326b" stroke="#e8c27b" stroke-width="2.2"/>
  <path fill="#f4d597" transform="translate(31 50) scale(.38)" d="${pips.s}"/>
  <path fill="#f4d597" d="M22 12 32 24 22 36 12 24ZM78 12 88 24 78 36 68 24ZM22 104 32 116 22 128 12 116ZM78 104 88 116 78 128 68 116Z"/>
  </svg></span>`

export const coin = '<span class="coin" aria-hidden="true"></span>'
export const diamond = '<i class="diamond" aria-hidden="true"></i>'
export function stack(color, height=1) {
  return `<span aria-hidden="true" class="stack ${color}" style="--count:${height}">${Array.from({length:height}, (_,i) => `<i style="--i:${i}"></i>`).join('')}</span>`
}
export function chips(amount, blind, large = false) {
  const ratio = amount / blind
  if (!large) return `<span class="chips">${stack(ratio > 5 ? 'blue' : ratio < 1 ? 'sun' : 'red', Math.min(5, Math.ceil(ratio) + 1))}</span>`
  const more = Math.max(0, Math.min(3, Math.floor(Math.log2(ratio / 2))))
  return `<span class="chips big">${stack('blue', 3 + more)}${stack('red', 5 + more)}${stack('sun', 2 + more)}</span>`
}
