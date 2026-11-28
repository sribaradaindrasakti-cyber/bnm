const { URL } = require('url');
const { handleResolveGmaps, sendJson } = require('../lib/backend');

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'OPTIONS') {
      return sendJson(res, 204, {});
    }

    const parsed = new URL(req.url || '/', 'http://localhost');
    const target = (req.query && req.query.url) || parsed.searchParams.get('url');

    const { status, payload } = await handleResolveGmaps(target);
    return sendJson(res, status, payload);
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Internal Error' });
  }
};
