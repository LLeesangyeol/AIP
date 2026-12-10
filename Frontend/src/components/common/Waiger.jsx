const states = new Set(['idle', 'hello', 'thinking', 'speaking', 'success', 'error', 'sleeping'])

export default function Waiger({ state = 'idle' }) {
  const active = states.has(state) ? state : 'idle'
  return <img key={active} src={import.meta.env.BASE_URL + 'assets/mascot/waiger-' + active + '.svg'}
    alt="" draggable="false" />
}
