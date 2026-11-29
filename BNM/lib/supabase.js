const https = require('https');
const { URL } = require('url');

function getSupabaseConfig() {
  const url = String(
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim().replace(/\/+$/, '');
  const key = String(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  return { url, key, configured: Boolean(url && key) };
}

function supabaseRequest(method, pathWithQuery, body = null) {
  const { url, key, configured } = getSupabaseConfig();
  if (!configured) {
    return Promise.resolve({ statusCode: 0, data: null, error: 'Supabase env belum dikonfigurasi' });
  }

  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(`${url}${pathWithQuery}`);
    } catch {
      return resolve({ statusCode: 0, data: null, error: 'SUPABASE_URL tidak valid' });
    }

    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    };
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
      headers['Prefer'] = 'resolution=merge-duplicates,return=representation';
    }

    const req = https.request(parsed, { method, headers }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (raw.length < 10000000) raw += chunk;
      });
      res.on('end', () => {
        let data = null;
        try {
          data = raw ? JSON.parse(raw) : null;
        } catch {
          data = raw;
        }
        resolve({ statusCode: res.statusCode, data, error: '' });
      });
    });

    req.on('error', (err) => resolve({ statusCode: 0, data: null, error: err.message }));
    req.setTimeout(6000, () => {
      req.destroy(new Error('Supabase request timeout'));
    });
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function loadAppStateFromSupabase() {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return { status: 200, payload: { configured: false, state: null } };
  }

  const res = await supabaseRequest('GET', '/rest/v1/bnm_app_state?id=eq.main&select=payload,updated_at');
  if (res.statusCode >= 200 && res.statusCode < 300) {
    const row = Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
    return {
      status: 200,
      payload: {
        configured: true,
        state: row ? row.payload : null,
        updatedAt: row ? row.updated_at : null,
      },
    };
  }

  return {
    status: 500,
    payload: {
      configured: true,
      error: (res.data && res.data.message) || res.error || `Supabase HTTP ${res.statusCode}`,
    },
  };
}

async function saveAppStateToSupabase(stateObj) {
  const cfg = getSupabaseConfig();
  if (!cfg.configured) {
    return { status: 200, payload: { ok: false, configured: false } };
  }

  const res = await supabaseRequest('POST', '/rest/v1/bnm_app_state?on_conflict=id', {
    id: 'main',
    payload: stateObj || {},
    updated_at: new Date().toISOString(),
  });

  if (res.statusCode >= 200 && res.statusCode < 300) {
    const row = Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null;
    return { status: 200, payload: { ok: true, configured: true, updatedAt: row ? row.updated_at : null } };
  }

  return {
    status: 500,
    payload: {
      ok: false,
      configured: true,
      error: (res.data && res.data.message) || res.error || `Supabase HTTP ${res.statusCode}`,
    },
  };
}

module.exports = {
  getSupabaseConfig,
  loadAppStateFromSupabase,
  saveAppStateToSupabase,
};
