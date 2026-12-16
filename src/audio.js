// Short synthesised cues, all local. Create the audio context on a user gesture.
let context
let noise
export function unlock() {
  if (!window.AudioContext && !window.webkitAudioContext) return
  try {
    if (!context) {
      context = new (window.AudioContext || window.webkitAudioContext)()
      noise = context.createBuffer(1, context.sampleRate / 4, context.sampleRate)
      const samples = noise.getChannelData(0)
      for (let i=0; i<samples.length; i++) samples[i] = Math.random()*2-1
    }
    if (context.state === 'suspended') context.resume().catch(() => {})
  } catch { context = null }
}
function note(frequency, level, length, offset=0, paper=false) {
  const t = context.currentTime + offset
  const envelope = context.createGain()
  envelope.gain.setValueAtTime(0, t)
  envelope.gain.linearRampToValueAtTime(level, t + (paper ? .016 : .003))
  envelope.gain.exponentialRampToValueAtTime(.0001, t + length)
  envelope.connect(context.destination)
  let source
  if (paper) {
    source = context.createBufferSource()
    source.buffer = noise
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(frequency, t)
    filter.frequency.exponentialRampToValueAtTime(frequency * .42, t + length)
    source.connect(filter).connect(envelope)
  } else {
    source = context.createOscillator()
    source.frequency.setValueAtTime(frequency, t)
    source.connect(envelope)
  }
  source.start(t)
  source.stop(t + length + .01)
}
export function play(kind) {
  if (!context || context.state !== 'running') return
  switch (kind) {
    case 'deal':
      for (let i=0; i<3; i++) note(5000 - i*380, .15, .13, i*.08, true)
      break
    case 'fold': note(2700,.18,.2,0,true); break
    case 'check':
      for (const t of [0,.095]) {
        note(235,.095,.08,t)
        note(780,.09,.057,t,true)
      }
      break
    case 'win':
    case 'turn':
      (kind === 'turn' ? [590,880] : [523,659,784,1047]).forEach((n,i) => note(n,.055,.42,i*.085))
      break
    default:
      for (const t of kind === 'raise' ? [0,.038,.105] : [0,.052]) {
        note(1350 + Math.random()*230,.053,.055,t)
        note(3200,.12,.068,t,true)
        note(490,.042,.046,t)
      }
  }
}
