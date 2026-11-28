const { readJsonBody, handleOltRenameOnu, sendJson } = require('../../lib/backend');

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 204, {});
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, appliedToOlt: false, reason: 'Method Not Allowed' });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      body = body ? JSON.parse(body) : {};
    } else if (!body) {
      body = await readJsonBody(req);
    }
    const { status, payload } = await handleOltRenameOnu(body || {});
    return sendJson(res, status, payload);
  } catch (err) {
    return sendJson(res, 500, { ok: false, appliedToOlt: false, reason: err.message });
  }
};
