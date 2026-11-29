const { URL } = require('url');
const { handleCheckOlt, sendJson } = require('../lib/backend');

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'OPTIONS') {
      return sendJson(res, 204, {});
    }

    const parsed = new URL(req.url || '/', 'http://localhost');
    const ip = (req.query && req.query.ip) || parsed.searchParams.get('ip');
    const port = (req.query && req.query.port) || parsed.searchParams.get('port');

    const { status, payload } = await handleCheckOlt(ip, port);
    return sendJson(res, status, payload);
  } catch (err) {
    return sendJson(res, 500, { online: false, reason: err.message || 'Internal Error' });
  }
};
