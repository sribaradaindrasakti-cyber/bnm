const { readJsonBody, sendJson } = require('../lib/backend');
const { loadAppStateFromSupabase, saveAppStateToSupabase } = require('../lib/supabase');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 204, {});
  }

  try {
    if (req.method === 'GET') {
      const { status, payload } = await loadAppStateFromSupabase();
      return sendJson(res, status, payload);
    }

    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        body = body ? JSON.parse(body) : {};
      } else if (!body) {
        body = await readJsonBody(req);
      }
      const { status, payload } = await saveAppStateToSupabase(body || {});
      return sendJson(res, status, payload);
    }

    return sendJson(res, 405, { error: 'Method Not Allowed' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
};
