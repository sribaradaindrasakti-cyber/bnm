const { readJsonBody, sendJson } = require('../../lib/backend');
const { handleEmailBackup } = require('../../lib/backup-mailer');

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'OPTIONS') {
      return sendJson(res, 204, {});
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }

    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
    const { status, payload } = await handleEmailBackup({
      method: req.method,
      body,
      authHeader,
    });
    return sendJson(res, status, payload);
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message || 'Internal Error' });
  }
};
