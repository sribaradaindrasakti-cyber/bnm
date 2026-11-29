const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const {
  readJsonBody,
  handleOltSync,
  handleOltRenameOnu,
  handleCheckOlt,
  handleResolveGmaps,
  sendJson,
} = require('./lib/backend');
const {
  loadAppStateFromSupabase,
  saveAppStateToSupabase,
} = require('./lib/supabase');
const { handleEmailBackup } = require('./lib/backup-mailer');

const PORT = process.env.PORT || 3005;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const handler = async (req, res) => {
  const reqUrl = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === 'OPTIONS' && reqUrl.pathname.startsWith('/api/')) {
    return sendJson(res, 204, {});
  }

  // API: Real-time OLT Auth + ONU & Redaman Sync (Hioso EPON / Web OLT)
  if (reqUrl.pathname === '/api/olt/sync' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const { status, payload } = await handleOltSync(body);
      return sendJson(res, status, payload);
    } catch (err) {
      return sendJson(res, 500, { online: false, authenticated: false, reason: err.message, onus: [] });
    }
  }

  // API: Rename ONU di OLT via Telnet CLI
  if (reqUrl.pathname === '/api/olt/rename-onu' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const { status, payload } = await handleOltRenameOnu(body);
      return sendJson(res, status, payload);
    } catch (err) {
      return sendJson(res, 500, { ok: false, appliedToOlt: false, reason: err.message });
    }
  }

  // API: Real-time TCP check untuk OLT IP:Port
  if (reqUrl.pathname === '/api/check-olt') {
    const { status, payload } = await handleCheckOlt(
      reqUrl.searchParams.get('ip'),
      reqUrl.searchParams.get('port')
    );
    return sendJson(res, status, payload);
  }

  // API: Resolve Google Maps shortlink (maps.app.goo.gl / goo.gl)
  if (reqUrl.pathname === '/api/resolve-gmaps') {
    const { status, payload } = await handleResolveGmaps(reqUrl.searchParams.get('url'));
    return sendJson(res, status, payload);
  }

  // API: Backup Otomatis & Manual ke Email (GET / POST)
  if (reqUrl.pathname === '/api/backup/email') {
    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
      const { status, payload } = await handleEmailBackup({
        method: req.method,
        body,
        authHeader,
      });
      return sendJson(res, status, payload);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  // API: Supabase App State Sync (GET / POST)
  if (reqUrl.pathname === '/api/state') {
    try {
      if (req.method === 'GET') {
        const { status, payload } = await loadAppStateFromSupabase();
        return sendJson(res, status, payload);
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        const { status, payload } = await saveAppStateToSupabase(body);
        return sendJson(res, status, payload);
      }
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  // Serve static files
  const filePath = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
  const safePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(__dirname, safePath);

  if (!fullPath.startsWith(__dirname) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    return res.end('Not Found');
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
};

const server = http.createServer(handler);

if (!process.env.VERCEL && require.main === module) {
  server.listen(PORT, () => {
    console.log(`ISP MAPS Gen-Z UI + OLT Sync berjalan di http://localhost:${PORT}`);
  });
}

module.exports = handler;
