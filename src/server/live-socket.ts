import { type IncomingMessage } from 'node:http'
import { type ViteDevServer } from 'vite'
import { WebSocketServer, type WebSocket } from 'ws'

// Dedicated channel so events also reach a pre-built bundle, which has no Vite HMR client
const LIVE_SOCKET_PATH = '/shelfmade-live'

const clientsByServer = new WeakMap<ViteDevServer, Set<WebSocket>>()

export function installLiveSocket(server: ViteDevServer) {
  const clients = new Set<WebSocket>()
  clientsByServer.set(server, clients)

  const wss = new WebSocketServer({ noServer: true })
  wss.on('connection', (socket) => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
  })

  server.httpServer?.on('upgrade', (request: IncomingMessage, socket, head) => {
    if (request.url !== LIVE_SOCKET_PATH) return
    wss.handleUpgrade(request, socket, head, (client) => wss.emit('connection', client))
  })
}

export function broadcastLiveEvent(server: ViteDevServer, event: string, data: unknown) {
  const payload = JSON.stringify({ event, data })
  for (const client of clientsByServer.get(server) ?? []) {
    if (client.readyState === client.OPEN) client.send(payload)
  }
}
