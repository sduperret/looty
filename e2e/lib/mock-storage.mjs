// Faux Nextcloud (Login Flow v2 et WebDAV) pour les tests e2e, sur un port libre.
import http from 'node:http'

const USER = 'alice@cloud.test', PASSWORD = 'app-password'
const ROOT = '/remote.php/dav/files/alice'
const files = {
  '/': ['Cours', 'photo.png'],
  '/Cours': ['Cours/plan d’été.pdf', 'Cours/notes.txt'],
}
const content = {
  '/photo.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  '/Cours/plan d’été.pdf': Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\ntrailer<</Root 1 0 R>>'),
  '/Cours/notes.txt': Buffer.from('Bonjour les notes'),
}

export async function startStorage() {
  const state = { allowed: false, revoked: false, base: '' }
  const ids = Object.keys(content)
  const entry = (path) => {
    const href = ROOT + path.split('/').map(encodeURIComponent).join('/')
    const props = content[path]
      ? `<d:resourcetype/><d:getcontentlength>${content[path].length}</d:getcontentlength><d:getlastmodified>Mon, 12 Jan 2026 09:39:20 GMT</d:getlastmodified><oc:fileid>${ids.indexOf(path) + 1}</oc:fileid>`
      : '<d:resourcetype><d:collection/></d:resourcetype>'
    return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
  }
  const server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, state.base).pathname)
    const send = (status, body = '', type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(body) }
    const xml = (entries) => send(207, `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${entries}</d:multistatus>`, 'application/xml')
    if (path === '/index.php/login/v2') return send(200, JSON.stringify({ poll: { token: 'tok', endpoint: `${state.base}/index.php/login/v2/poll` }, login: `${state.base}/login/flow` }))
    if (path === '/index.php/login/v2/poll') return state.allowed ? send(200, JSON.stringify({ server: state.base, loginName: USER, appPassword: PASSWORD })) : send(404, '[]')
    if (path === '/login/flow') { state.allowed = true; return send(200, '<h1>Account access granted</h1>', 'text/html') }
    if (state.revoked || req.headers.authorization !== `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`) return send(401)
    if (path === '/ocs/v2.php/core/apppassword' && req.method === 'DELETE') { state.revoked = true; return send(200, '{}') }
    if (path === '/remote.php/dav/') return xml('<d:response><d:href>/remote.php/dav/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/remote.php/dav/principals/users/alice/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>')
    if (!path.startsWith(ROOT)) return send(404)
    const item = path.slice(ROOT.length).replace(/\/$/, '') || '/'
    if (req.method === 'GET') return content[item] ? send(200, content[item], 'application/octet-stream') : send(404)
    if (files[item]) return xml([item, ...(req.headers.depth === '1' ? files[item].map((f) => `/${f}`) : [])].map(entry).join(''))
    return content[item] ? xml(entry(item)) : send(404)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  state.base = `http://127.0.0.1:${server.address().port}`
  return { state, stop: () => { server.closeAllConnections(); server.close() } }
}
