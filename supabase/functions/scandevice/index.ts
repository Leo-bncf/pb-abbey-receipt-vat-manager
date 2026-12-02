// PB Abbey · scandevice — the door the home scanner PC uses.
//
// The app (Upload page, Receipts & VAT or Carnas) adds a row to scan_requests.
// The scan agent on the PC next to the scanner long-polls here with its own key,
// takes the request, scans the pile, and uploads the PDF here. We store it and
// add a normal scan_jobs row, so the usual reader picks it up.
//
// The device key can only do that: take its own requests, report progress and
// drop a PDF. It cannot read or change anything else. Keys are stored hashed
// (scan_devices.token_hash); disable one by setting scan_devices.disabled = true.
const API = Deno.env.get('SUPABASE_URL') ?? 'http://api-gw:8000'
const PUBLIC = Deno.env.get('SUPABASE_PUBLIC_URL') ?? 'https://api.pbabbey.com'
const SRK = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const MAX_BYTES = 90 * 1024 * 1024
const STALE_MIN = 15 // a taken request with no news for this long is marked failed

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'x-scan-key, content-type, apikey, authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

async function rest(method: string, path: string, body?: unknown, prefer = 'return=representation') {
  const r = await fetch(`${API}/rest/v1/${path}`, {
    method,
    headers: { apikey: SRK, Authorization: `Bearer ${SRK}`, 'Content-Type': 'application/json', Prefer: prefer },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} ${r.status}: ${t.slice(0, 200)}`)
  return t ? JSON.parse(t) : null
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function device(req: Request) {
  const key = (req.headers.get('x-scan-key') ?? '').trim()
  if (key.length < 32) return null
  const rows = await rest('GET', `scan_devices?token_hash=eq.${await sha256(key)}&disabled=eq.false&select=id,name`)
  return rows?.[0] ?? null
}

const now = () => new Date().toISOString()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Take the oldest waiting request (for this device or for any scanner).
async function claim(dev: { id: string }) {
  const since = new Date(Date.now() - STALE_MIN * 60000).toISOString()
  const waiting = await rest('GET', `scan_requests?status=eq.queued&created_date=gte.${since}&or=(device_id.is.null,device_id.eq.${dev.id})&order=created_date.asc&limit=1`)
  if (!waiting?.length) return null
  const got = await rest('PATCH', `scan_requests?id=eq.${waiting[0].id}&status=eq.queued`, { status: 'claimed', device_id: dev.id, updated_date: now() })
  return got?.[0] ?? null
}

async function handle(req: Request, url: URL) {
  const dev = await device(req)
  if (!dev) return json({ error: 'unknown or disabled scanner key' }, 401)
  const action = url.searchParams.get('action') || 'poll'

  if (action === 'poll') {
    const version = (url.searchParams.get('v') || '').slice(0, 20)
    await rest('PATCH', `scan_devices?id=eq.${dev.id}`, { last_seen: now(), agent_version: version || null }, 'return=minimal')
    // Requests that were taken but never finished (PC switched off mid-scan…).
    await rest('PATCH', `scan_requests?device_id=eq.${dev.id}&status=in.(claimed,scanning,uploading)&updated_date=lt.${new Date(Date.now() - STALE_MIN * 60000).toISOString()}`,
      { status: 'error', error: 'The scanner stopped answering', updated_date: now() }, 'return=minimal')
    // Long poll: answer as soon as something is asked, or after ~25 s.
    const until = Date.now() + Math.min(25, Number(url.searchParams.get('wait') || 25)) * 1000
    for (;;) {
      const r = await claim(dev)
      if (r) return json({ request: { id: r.id, workspace: r.workspace, options: r.options || {} } })
      if (Date.now() > until) return json({ request: null })
      await sleep(1500)
    }
  }

  const id = url.searchParams.get('id') || ''
  const mine = id ? (await rest('GET', `scan_requests?id=eq.${encodeURIComponent(id)}&device_id=eq.${dev.id}&select=*`))?.[0] : null
  if (!mine) return json({ error: 'no such request for this scanner' }, 404)
  // Cancelled from the app ("Cancel" / "Reset scanner"): tell the agent to stop the scan.
  if (mine.status === 'cancelled') return json({ ok: true, cancel: true })
  if (['done', 'error'].includes(mine.status)) return json({ error: `request already ${mine.status}` }, 409)

  if (action === 'status') {
    const b = await req.json().catch(() => ({}))
    await rest('PATCH', `scan_devices?id=eq.${dev.id}`, { last_seen: now() }, 'return=minimal') // heartbeat while scanning
    const status = ['scanning', 'uploading', 'error'].includes(b.status) ? b.status : null
    if (!status) return json({ error: 'bad status' }, 400)
    await rest('PATCH', `scan_requests?id=eq.${mine.id}`,
      { status, error: status === 'error' ? String(b.error || 'Scan failed').slice(0, 300) : null, pages: Number.isFinite(b.pages) ? b.pages : mine.pages, updated_date: now() }, 'return=minimal')
    return json({ ok: true })
  }

  if (action === 'upload') {
    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length < 100 || bytes.length > MAX_BYTES) return json({ error: `file size ${bytes.length} not accepted` }, 400)
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') return json({ error: 'not a PDF' }, 400)
    const pages = Number(url.searchParams.get('pages')) || null
    const blank = Number(url.searchParams.get('blank')) || 0
    // File name in French local time (the scanner is in France): "Scan 2026-11-28 15h45.pdf"
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map((x) => [x.type, x.value]))
    const stamp = `${p.year}-${p.month}-${p.day} ${p.hour}h${p.minute}`
    const fileName = `Scan ${stamp}.pdf`
    const path = `${Date.now()}_scan_${crypto.randomUUID().slice(0, 8)}.pdf`
    const up = await fetch(`${API}/storage/v1/object/receipts/${path}`, {
      method: 'POST', headers: { apikey: SRK, Authorization: `Bearer ${SRK}`, 'Content-Type': 'application/pdf' }, body: bytes,
    })
    if (!up.ok) return json({ error: `storage ${up.status}: ${(await up.text()).slice(0, 150)}` }, 502)
    const job = (await rest('POST', 'scan_jobs', {
      file_url: `${PUBLIC}/storage/v1/object/public/receipts/${path}`, file_name: fileName, file_type: 'pdf',
      folder_id: mine.folder_id || null, period: mine.period || null, source: 'scanner',
      workspace: mine.workspace, created_by: mine.created_by || null, notify_email: null,
    }))?.[0]
    await rest('PATCH', `scan_requests?id=eq.${mine.id}`, { status: 'done', pages, blank_pages: blank, job_id: job?.id ?? null, error: null, updated_date: now() }, 'return=minimal')
    return json({ ok: true, job_id: job?.id, file_name: fileName })
  }

  return json({ error: 'unknown action' }, 400)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  try {
    return await handle(req, new URL(req.url))
  } catch (e) {
    console.error('scandevice', e)
    return json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, 500)
  }
})
