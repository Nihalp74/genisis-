import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Host } from '@genesis/host'

const MAX_BODY = 40 * 1024 * 1024
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src data:; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { ...HEADERS, 'Content-Type': `${type}; charset=utf-8` })
  res.end(body)
}
async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = []
  let size = 0
  for await (const p of req as AsyncIterable<Buffer>) {
    size += p.length
    if (size > MAX_BODY) throw new RangeError('too large')
    parts.push(p)
  }
  return Buffer.concat(parts).toString('utf8')
}

/**
 * Listens on this computer only. A page on another site could still aim requests at a local port,
 * so the Host must be local and every call must carry a header that other sites cannot send.
 */
export function createGenesisServer(host: Host, page: string, version: string): Server {
  return createServer((req, res) => {
    void (async () => {
      const port = (req.socket.address() as { port?: number }).port
      const local = [`localhost:${port}`, `127.0.0.1:${port}`]
      if (!local.includes(req.headers.host ?? '')) return send(res, 403, 'text/plain', 'Open Genesis at its local address.')
      const path = (req.url ?? '/').split('?')[0]
      if (req.method === 'GET' && path === '/') return send(res, 200, 'text/html', page)
      if (req.method === 'GET' && path === '/api/health') return send(res, 200, 'application/json', JSON.stringify({ ok: true, app: 'genesis', version }))
      if (req.method === 'POST' && path === '/api/call') {
        const origin = req.headers.origin
        if (req.headers['x-genesis'] !== '1' || (origin && !local.some(l => origin === `http://${l}`))) return send(res, 403, 'text/plain', 'Refused.')
        let body: { profile?: unknown; name?: unknown; args?: unknown }
        try { body = JSON.parse(await readBody(req)) as typeof body } catch (e) {
          const big = e instanceof RangeError
          return send(res, big ? 413 : 400, 'application/json', JSON.stringify({ ok: false, error: { code: 'invalid', message: big ? 'That is too large for Genesis to read.' : 'The request was not readable.' } }))
        }
        return send(res, 200, 'application/json', JSON.stringify(await host.call(String(body?.profile ?? ''), String(body?.name ?? ''), body?.args)))
      }
      send(res, 404, 'text/plain', 'Not found.')
    })().catch(e => { console.error(e); if (!res.headersSent) send(res, 500, 'text/plain', 'Genesis had a problem.'); else res.end() })
  })
}
