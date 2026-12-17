import { type IncomingMessage, type Server as HttpServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'

// Dedicated channel so events also reach a pre-built bundle, which has no Vite HMR client
const LIVE_SOCKET_PATH = '/shelfmade-live'

const clientsByServer = new WeakMap<HttpServer, Set<WebSocket>>()

// Takes the app server directly; a ViteDevServer's own httpServer is null in middleware mode
export function installLiveSocket(httpServer: HttpServer) {
  const clients = new Set<WebSocket>()
  clientsByServer.set(httpServer, clients)

  const wss = new WebSocketServer({ noServer: true })
  wss.on('connection', (socket) => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
  })

  httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
    if (request.url !== LIVE_SOCKET_PATH) return
    wss.handleUpgrade(request, socket, head, (client) => wss.emit('connection', client))
  })
}

export function broadcastLiveEvent(httpServer: HttpServer, event: string, data: unknown) {
  const payload = JSON.stringify({ event, data })
  for (const client of clientsByServer.get(httpServer) ?? []) {
    if (client.readyState === client.OPEN) client.send(payload)
  }
}
