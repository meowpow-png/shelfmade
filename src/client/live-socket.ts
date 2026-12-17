// Own WebSocket channel, independent of Vite's HMR client so it also works from a pre-built bundle.
const RECONNECT_DELAY_MS = 1000

type Listener = (data: unknown) => void

interface LiveSocket {
  on(event: string, listener: Listener): void
}

function createLiveSocket(): LiveSocket {
  const listeners = new Map<string, Set<Listener>>()

  function connect() {
    const url = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/shelfmade-live`
    const socket = new WebSocket(url)

    socket.addEventListener('message', (message) => {
      const { event, data } = JSON.parse(message.data as string) as { event: string; data: unknown }
      listeners.get(event)?.forEach((listener) => listener(data))
    })

    socket.addEventListener('close', () => {
      setTimeout(connect, RECONNECT_DELAY_MS)
    })
  }

  connect()

  return {
    on(event, listener) {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
    },
  }
}

// Cached on hot.data so an HMR remount of a module that uses this doesn't open a second connection
export function getLiveSocket(): LiveSocket {
  const hot = import.meta.hot
  return hot
    ? (hot.data.liveSocket ??= createLiveSocket())
    : (moduleLiveSocket ??= createLiveSocket())
}

let moduleLiveSocket: LiveSocket | undefined
