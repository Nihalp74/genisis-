import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { GenesisError, type ErrorCode } from '@genesis/contracts'
import type { Host } from '@genesis/host'
import { SESSION_MS, type SqliteDirectory } from '@genesis/storage/directory'
import { auth } from './auth.ts'

const MAX_BODY = 64 * 1024 * 1024
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src data:; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
}
type Extra = Record<string, string>
function send(res: ServerResponse, status: number, type: string, body: string, extra: Extra = {}): void {
  res.writeHead(status, { ...HEADERS, ...extra, 'Content-Type': `${type}; charset=utf-8` })
  res.end(body)
}
const fail = (res: ServerResponse, status: number, code: ErrorCode, message: string) => send(res, status, 'application/json', JSON.stringify({ ok: false, error: { code, message } }))

class TooLarge extends Error {}
async function readJson(req: IncomingMessage, max: number): Promise<unknown> {
  const parts: Buffer[] = []
  let size = 0
  for await (const p of req as AsyncIterable<Buffer>) {
    size += p.length
    if (size > max) throw new TooLarge()
    parts.push(p)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
}
function device(agent: string | undefined): string {
  const a = agent ?? ''
  const browser = /Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : 'A browser'
  const os = /Windows/.test(a) ? 'Windows' : /Android/.test(a) ? 'Android' : /iPhone|iPad/.test(a) ? 'iOS' : /Mac OS/.test(a) ? 'macOS' : /Linux/.test(a) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}

export interface ServerParts { host: Host; directory: SqliteDirectory; page: string; version: string }

/**
 * Listens on this computer only. A page on another site could still aim requests at a local port,
 * so the Host must be local, every call must carry a header other sites cannot send, and the session cookie is SameSite.
 */
export function createGenesisServer({ host, directory, page, version }: ServerParts): Server {
  const server = createServer((req, res) => {
    void (async () => {
      const port = (req.socket.address() as { port?: number }).port
      const local = [`localhost:${port}`, `127.0.0.1:${port}`]
      if (!local.includes(req.headers.host ?? '')) return send(res, 403, 'text/plain', 'Open Genesis at its local address.')
      const path = (req.url ?? '/').split('?')[0]
      if (req.method === 'GET' && path === '/') return send(res, 200, 'text/html', page)
      if (req.method === 'GET' && path === '/api/health') return send(res, 200, 'application/json', JSON.stringify({ ok: true, app: 'genesis', version }))
      if (req.method !== 'POST' || (path !== '/api/call' && path !== '/api/auth')) return send(res, 404, 'text/plain', 'Not found.')

      const origin = req.headers.origin
      if (req.headers['x-genesis'] !== '1' || (origin && !local.some(l => origin === `http://${l}`))) return send(res, 403, 'text/plain', 'Refused.')
      // Cookies are shared between ports on one computer, so the name carries the port.
      const cookie = `genesis_${port}`
      const token = req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1)
      const who = directory.session(token)
      if (path === '/api/call' && !who) { req.resume(); return fail(res, 401, 'signed-out', 'Sign in to continue.') }
      let body: unknown
      try { body = await readJson(req, path === '/api/auth' ? 10_000 : MAX_BODY) } catch (e) {
        if (!(e instanceof TooLarge) && !(e instanceof SyntaxError)) throw e
        return e instanceof TooLarge ? fail(res, 413, 'invalid', 'That is too large for Genesis to read.') : fail(res, 400, 'invalid', 'The request was not readable.')
      }
      if (path === '/api/auth') {
        try {
          const { token: next, ...result } = await auth(directory, token, device(req.headers['user-agent']), body)
          const set: Extra = next === undefined ? {} : { 'Set-Cookie': `${cookie}=${next ?? ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${next ? SESSION_MS / 1000 : 0}` }
          return send(res, 200, 'application/json', JSON.stringify({ ok: true, result }), set)
        } catch (e) {
          if (e instanceof GenesisError) return fail(res, 200, e.code, e.message)
          throw e
        }
      }
      const b = (body ?? {}) as { workspace?: unknown; name?: unknown; args?: unknown }
      send(res, 200, 'application/json', JSON.stringify(await host.call(who!, String(b.workspace ?? ''), String(b.name ?? ''), b.args)))
    })().catch(e => {
      console.error(new Date().toISOString(), e)
      if (!res.headersSent) fail(res, 500, 'internal', 'Genesis had a problem. Nothing was changed.'); else res.end()
    })
  })
  server.requestTimeout = 120_000
  server.headersTimeout = 20_000
  return server
}
