const http = require('http');
const https = require('https');
const net = require('net');
const { URL } = require('url');

function isValidIndonesiaCoord(lat, lng) {
  if (isNaN(lat) || isNaN(lng)) return false;
  if (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01) return false;
  return lat >= -11.2 && lat <= 6.2 && lng >= 94.9 && lng <= 141.1;
}

const OLC_ALPHABET = '23456789CFGHJMPQRVWX';
function decodeFullPlusCode(code) {
  const clean = String(code || '').toUpperCase().replace(/\+/g, '');
  if (clean.length < 8) return null;
  let lat = 0;
  let lng = 0;
  let latPlace = 20;
  let lngPlace = 20;
  const pairCount = Math.min(5, Math.floor(clean.length / 2));
  for (let i = 0; i < pairCount; i++) {
    const latDigit = OLC_ALPHABET.indexOf(clean[i * 2]);
    const lngDigit = OLC_ALPHABET.indexOf(clean[i * 2 + 1]);
    if (latDigit < 0 || lngDigit < 0) return null;
    lat += latDigit * latPlace;
    lng += lngDigit * lngPlace;
    latPlace /= 20;
    lngPlace /= 20;
  }
  lat -= 90;
  lng -= 180;
  let latStep = latPlace * 20;
  let lngStep = lngPlace * 20;
  for (let i = 10; i < clean.length; i++) {
    const idx = OLC_ALPHABET.indexOf(clean[i]);
    if (idx < 0) break;
    latStep /= 5;
    lngStep /= 4;
    lat += Math.floor(idx / 4) * latStep;
    lng += (idx % 4) * lngStep;
  }
  return {
    lat: parseFloat((lat + latStep / 2).toFixed(6)),
    lng: parseFloat((lng + lngStep / 2).toFixed(6)),
  };
}

function recoverPlusCodeNear(shortCode, refLat, refLng) {
  const m = String(shortCode || '').toUpperCase().match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/);
  if (!m) return null;
  const code = m[1];
  const plusIdx = code.indexOf('+');
  if (plusIdx >= 8) return decodeFullPlusCode(code);
  const padLen = 8 - plusIdx;
  if (padLen !== 2 && padLen !== 4) return null;

  // Encode reference lat/lng into 4 chars (or 2 chars) prefix and pick closest candidate
  const rLat = Math.min(Math.max(refLat + 90, 0), 179.9999);
  const rLng = Math.min(Math.max(refLng + 180, 0), 359.9999);
  const c0 = Math.floor(rLat / 20);
  const c1 = Math.floor(rLng / 20);
  const c2 = Math.floor((rLat % 20));
  const c3 = Math.floor((rLng % 20));
  const basePrefix = padLen === 2
    ? (OLC_ALPHABET[c0] + OLC_ALPHABET[c1])
    : (OLC_ALPHABET[c0] + OLC_ALPHABET[c1] + OLC_ALPHABET[c2] + OLC_ALPHABET[c3]);

  const resSize = padLen === 2 ? 20 : 1;
  let best = null;
  let bestDist = Infinity;
  for (const dLat of [-resSize, 0, resSize]) {
    for (const dLng of [-resSize, 0, resSize]) {
      const nLat = Math.min(Math.max(refLat + dLat + 90, 0), 179.9999);
      const nLng = Math.min(Math.max(refLng + dLng + 180, 0), 359.9999);
      const p = padLen === 2
        ? (OLC_ALPHABET[Math.floor(nLat / 20)] + OLC_ALPHABET[Math.floor(nLng / 20)])
        : (OLC_ALPHABET[Math.floor(nLat / 20)] + OLC_ALPHABET[Math.floor(nLng / 20)] + OLC_ALPHABET[Math.floor(nLat % 20)] + OLC_ALPHABET[Math.floor(nLng % 20)]);
      const cand = decodeFullPlusCode(p + code);
      if (cand && isValidIndonesiaCoord(cand.lat, cand.lng)) {
        const dist = Math.hypot(cand.lat - refLat, cand.lng - refLng);
        if (dist < bestDist) {
          bestDist = dist;
          best = cand;
        }
      }
    }
  }
  return best || decodeFullPlusCode(basePrefix + code);
}

function geocodeJsonGet(url) {
  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'BNM-GIS-Importer/1.1 (https://bnm-gis.vercel.app)' }
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { if (body.length < 32000) body += c; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(2200, () => { req.destroy(); resolve(null); });
  });
}

async function geocodeNominatim(query) {
  if (!query || query.length < 3) return null;
  // Photon lebih cepat & tidak memblokir IP cloud Vercel
  const photon = await geocodeJsonGet(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(query + ', Indonesia')}`);
  const feat = photon && Array.isArray(photon.features) && photon.features[0];
  if (feat && feat.geometry && Array.isArray(feat.geometry.coordinates)) {
    const lng = parseFloat(feat.geometry.coordinates[0]);
    const lat = parseFloat(feat.geometry.coordinates[1]);
    if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
  }
  const arr = await geocodeJsonGet(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=id&limit=1&q=${encodeURIComponent(query)}`);
  if (Array.isArray(arr) && arr[0]) {
    const lat = parseFloat(arr[0].lat);
    const lng = parseFloat(arr[0].lon);
    if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
  }
  return null;
}

function buildNormalizedGeocodeQueries(placeText) {
  const cleaned = String(placeText || '')
    .replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '')
    .replace(/\b(?:RT|RW)\.?\s*\d+(?:\s*\/\s*(?:RW)?\.?\s*\d+)?\b/gi, '')
    .replace(/\bJl\.?\s+/gi, 'Jalan ')
    .replace(/\bJln\.?\s+/gi, 'Jalan ')
    .replace(/\bGg\.?\s+/gi, 'Gang ')
    .replace(/\b(?:Kabupaten|Kab\.?|Kecamatan|Kec\.?|Kelurahan|Kel\.?)\s+/gi, '')
    .replace(/\b\d{5}\b/g, '')
    .replace(/\s*,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '');

  const parts = cleaned.split(',').map(s => s.trim()).filter(Boolean);
  const queries = [];
  if (cleaned) queries.push(cleaned);
  if (parts.length >= 2) {
    queries.push(parts.slice(1).join(', '));
  }
  if (parts.length >= 3) {
    queries.push(`${parts[0]}, ${parts[parts.length - 2]}`);
    queries.push(parts.slice(-3).join(', '));
  }
  if (parts.length >= 2) {
    queries.push(`${parts[0]}, ${parts[1]}`);
    queries.push(parts.slice(-2).join(', '));
  }
  return [...new Set(queries.filter(q => q.length >= 3))];
}

function extractPlaceFromGmapsUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const m = u.pathname.match(/\/maps\/place\/([^/]+)/i);
    if (!m) return '';
    return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
  } catch {
    return '';
  }
}

function parseDmsCoordPair(str) {
  let decoded = String(str || '');
  try { decoded = decodeURIComponent(decoded.replace(/\+/g, ' ')); } catch {}
  const m = decoded.match(/(\d{1,2})°\s*(\d{1,2})['′]\s*(\d+(?:\.\d+)?)["″]?\s*([NS])\s*[,\s]+\s*(\d{1,3})°\s*(\d{1,2})['′]\s*(\d+(?:\.\d+)?)["″]?\s*([EW])/i);
  if (!m) return null;
  let lat = parseFloat(m[1]) + parseFloat(m[2]) / 60 + parseFloat(m[3]) / 3600;
  if (m[4].toUpperCase() === 'S') lat = -lat;
  let lng = parseFloat(m[5]) + parseFloat(m[6]) / 60 + parseFloat(m[7]) / 3600;
  if (m[8].toUpperCase() === 'W') lng = -lng;
  return isValidIndonesiaCoord(lat, lng) ? { lat: parseFloat(lat.toFixed(6)), lng: parseFloat(lng.toFixed(6)) } : null;
}

function extractCoordsFromText(text) {
  if (!text) return null;
  const dms = parseDmsCoordPair(text);
  if (dms) return dms;

  const normalized = String(text)
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002c|\\x2c/gi, ',')
    .replace(/\\u003d|\\x3d/gi, '=')
    .replace(/&amp;/gi, '&')
    .replace(/%2C/gi, ',');

  const patterns = [
    { re: /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /\/maps\/(?:search|dir(?:\/[^/?#]+)?)\/(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /[?&](?:q|query|destination|daddr|sll|ll)=(?:loc:)?(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/gi, swap: true },
    { re: /\[null\s*,\s*null\s*,\s*(-?\d+\.\d{4,})\s*,\s*(-?\d+\.\d{4,})\]/gi, swap: false },
    { re: /<meta[^>]+content=["'][^"']*staticmap[^"']*center=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?=[^"']*zoom=(?:1[5-9]|2[0-2]))/gi, swap: false },
  ];
  for (const { re, swap } of patterns) {
    for (const m of normalized.matchAll(re)) {
      const lat = parseFloat(swap ? m[2] : m[1]);
      const lng = parseFloat(swap ? m[1] : m[2]);
      if (isValidIndonesiaCoord(lat, lng)) {
        return { lat, lng };
      }
    }
  }
  return null;
}

function fetchFollowRedirects(targetUrl, maxRedirects = 6) {
  return new Promise((resolve, reject) => {
    const visit = (currentUrl, depth) => {
      if (depth > maxRedirects) return reject(new Error('Too many redirects'));
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch {
        return reject(new Error('Invalid URL'));
      }

      if (parsed.hostname.includes('consent.google') && parsed.searchParams.get('continue')) {
        return visit(parsed.searchParams.get('continue'), depth + 1);
      }

      const client = parsed.protocol === 'https:' ? https : http;
      const req = client.get(
        currentUrl,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
            Cookie: 'CONSENT=YES+cb.20210328-17-p0.id+FX+111',
          },
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            res.resume();
            const fromLoc = extractCoordsFromText(nextUrl);
            if (fromLoc) {
              return resolve({ finalUrl: nextUrl, coords: fromLoc });
            }
            return visit(nextUrl, depth + 1);
          }

          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (body.length < 550000) body += chunk;
          });
          res.on('end', async () => {
            let coords = extractCoordsFromText(currentUrl) || extractCoordsFromText(body);
            if (!coords) {
              const placeText = extractPlaceFromGmapsUrl(currentUrl);
              if (placeText) {
                const plusMatch = placeText.match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
                const queries = buildNormalizedGeocodeQueries(placeText);
                if (plusMatch) {
                  // Decode Plus Code langsung (cepat 0ms); jika ada hint kota ambil 1x saja
                  const hintQ = queries[queries.length - 1];
                  const ref = hintQ ? await geocodeNominatim(hintQ) : null;
                  coords = recoverPlusCodeNear(plusMatch[1], ref ? ref.lat : -7.0, ref ? ref.lng : 110.0);
                }
                if (!coords) {
                  for (const q of queries.slice(0, 2)) {
                    coords = await geocodeNominatim(q);
                    if (coords) break;
                  }
                }
              }
            }
            resolve({ finalUrl: currentUrl, coords });
          });
        }
      );
      req.on('error', reject);
      req.setTimeout(8000, () => {
        req.destroy(new Error('Timeout'));
      });
    };

    visit(targetUrl, 0);
  });
}

function checkTcpPort(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (online, reason = '') => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ online, latencyMs: Date.now() - start, reason });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true, 'Connected'));
    socket.on('timeout', () => finish(false, 'Timeout'));
    socket.on('error', (err) => finish(false, err.code || err.message));
    socket.connect(port, host);
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5242880) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function httpRequestWithAuth(targetUrl, username, password, opts = {}) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return resolve({ statusCode: 0, body: '', headers: {}, error: 'Invalid URL' });
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const method = opts.method || 'GET';
    const timeoutMs = opts.timeoutMs || 3500;
    const cookieJar = opts.cookieJar || [];
    const headers = {
      'User-Agent': 'BNM-OLT-Sync/1.0',
    };
    if (username || password) {
      const token = Buffer.from(`${username || ''}:${password || ''}`).toString('base64');
      headers['Authorization'] = `Basic ${token}`;
    }
    if (cookieJar.length > 0) {
      headers['Cookie'] = cookieJar.join('; ');
    }
    if (opts.body) {
      headers['Content-Type'] = opts.contentType || 'application/x-www-form-urlencoded';
      headers['Content-Length'] = Buffer.byteLength(opts.body);
    }

    const req = client.request(targetUrl, { method, headers, rejectUnauthorized: false }, (res) => {
      const setCookies = res.headers['set-cookie'];
      if (Array.isArray(setCookies)) {
        setCookies.forEach((sc) => {
          const kv = sc.split(';')[0].trim();
          if (kv) {
            const key = kv.split('=')[0];
            const idx = cookieJar.findIndex((c) => c.startsWith(`${key}=`));
            if (idx >= 0) cookieJar[idx] = kv;
            else cookieJar.push(kv);
          }
        });
      }

      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 400000) body += chunk;
      });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, body, headers: res.headers || {}, error: '' });
      });
    });
    req.on('error', (err) => resolve({ statusCode: 0, body: '', headers: {}, error: err.code || err.message }));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve({ statusCode: 0, body: '', headers: {}, error: 'Timeout' });
    });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function httpGetWithAuth(targetUrl, username, password, timeoutMs = 3500, cookieJar = []) {
  return httpRequestWithAuth(targetUrl, username, password, { method: 'GET', timeoutMs, cookieJar });
}

function discoverOltLinks(html) {
  if (!html) return [];
  const links = new Set();
  const attrMatches = [
    ...html.matchAll(/<(?:frame|iframe)\b[^>]*\bsrc\s*=\s*['"]?([^'">\s]+)['"]?/gi),
    ...html.matchAll(/<a\b[^>]*\bhref\s*=\s*['"]?([^'">\s]+)['"]?/gi),
    ...html.matchAll(/(?:location\.href|window\.open)\s*=?\s*\(?\s*['"]([^'"]+)['"]/gi),
    // Tangkap link menu JS seperti dTree / array Hioso: 'onuOverview.asp', 'allOnuList.asp?pon=0/1/1', '/goform/...'
    ...html.matchAll(/['"]([^'"\s<>]*(?:onu|pon|left|menu|main|tree|overview|all|goform)[^'"\s<>]*\.(?:asp|htm|html|cgi|php)[^'"\s<>]*|\/goform\/[^'"\s<>]+)['"]/gi),
  ];
  attrMatches.forEach((m) => {
    const raw = (m[1] || '').trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('javascript:') || /\.(?:css|js|png|jpg|gif|ico)$/i.test(raw)) return;
    links.add(raw.startsWith('/') ? raw : `/${raw.replace(/^\.\//, '')}`);
  });
  return Array.from(links);
}

async function tryFormLogin(baseUrl, html, username, password, cookieJar) {
  if (!html || !/type\s*=\s*['"]?password/i.test(html)) return false;
  const actionMatch = html.match(/<form\b[^>]*\baction\s*=\s*['"]?([^'">\s]+)['"]?/i);
  const actionPath = actionMatch ? (actionMatch[1].startsWith('/') ? actionMatch[1] : `/${actionMatch[1]}`) : '/goform/formLogin';
  const userFieldMatch = html.match(/<input\b[^>]*name\s*=\s*['"]?([^'">\s]*(?:user|name|login|account)[^'">\s]*)['"]?/i);
  const passFieldMatch = html.match(/<input\b[^>]*name\s*=\s*['"]?([^'">\s]*(?:pass|pwd)[^'">\s]*)['"]?/i);
  const uField = userFieldMatch ? userFieldMatch[1] : 'username';
  const pField = passFieldMatch ? passFieldMatch[1] : 'password';
  const formBody = `${encodeURIComponent(uField)}=${encodeURIComponent(username || '')}&${encodeURIComponent(pField)}=${encodeURIComponent(password || '')}`;

  const resp = await httpRequestWithAuth(`${baseUrl}${actionPath}`, username, password, {
    method: 'POST',
    body: formBody,
    cookieJar,
    timeoutMs: 3500,
  });
  return resp.statusCode >= 200 && resp.statusCode < 400;
}

const VENDOR_HTTP_PATHS = {
  hioso: [
    '/', '/index.asp', '/onuAllList.asp', '/allOnuList.asp', '/onuList.asp',
    '/onuOverview.asp', '/onuInfo.asp', '/onu_info.asp', '/onuConfig.asp',
    '/ponInfo.asp', '/onuStatus.asp', '/onuOptical.asp', '/epon/onuList.asp', '/goform/onuList'
  ],
  hsgq: ['/', '/api/onu/list', '/onu_list', '/cgi-bin/onu.cgi', '/gpon_onu_info.asp', '/epon_onu_info.asp'],
  'c-data': ['/', '/onu_info.asp', '/onuList.asp', '/cgi-bin/h.cgi', '/action/onu_list', '/gpon/onu_list'],
  cdat: ['/', '/onu_info.asp', '/onuList.asp', '/cgi-bin/h.cgi', '/action/onu_list', '/gpon/onu_list'],
  zte: ['/', '/login.html', '/gpononu.html', '/onuinfo.html', '/api/onu', '/rest/onu'],
  huawei: ['/', '/onuList.asp', '/gpon_onu_list.asp', '/api/onu/list'],
  fiberhome: ['/', '/onu_info.asp', '/onuList.asp', '/api/onu/list'],
  vsol: ['/', '/onu_info.asp', '/pon_onu_info.asp', '/gpon_onu_list.asp', '/epon_onu_list.asp'],
  default: ['/', '/onuList.asp', '/onuInfo.asp', '/onu_info.asp', '/api/onu/list', '/gpon_onu_info.asp'],
};

function parseVendorOnusFromJson(text, ponCount = 2) {
  if (!text) return [];
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return [];
  try {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed.data || parsed.list || parsed.onus || parsed.rows || []);
    if (!Array.isArray(list)) return [];

    return list
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const macOrSn = String(
          item.mac || item.macaddr || item.sn || item.serial || item.onu_sn || item.ont_sn || ''
        ).trim().toUpperCase();
        if (!macOrSn) return null;

        const ponRaw = String(item.pon || item.pon_id || item.port_id || item.ponPort || ((idx % ponCount) + 1));
        const ponNumMatch = ponRaw.match(/(\d+)$/);
        const ponNum = ponNumMatch ? ponNumMatch[1] : String((idx % ponCount) + 1);
        const rxRaw = parseFloat(item.rx_power ?? item.rxPower ?? item.rx_dbm ?? item.receive_power ?? item.optical_rx ?? -20.0);
        const statusText = String(item.status ?? item.state ?? item.online ?? 'Online');
        const isOffline = /offline|down|los|0|false/i.test(statusText);

        return {
          onuId: item.onuId || `PON0/${ponNum}:${idx + 1}`,
          code: item.code || `CUST-OLT-${100 + idx}`,
          name: String(item.name || item.onu_name || item.desc || item.description || `ONU-${macOrSn.slice(-5)}`).trim(),
          ponPort: `PON ${ponNum}`,
          mac: macOrSn,
          rxPowerDbm: !isNaN(rxRaw) ? rxRaw : -20.0,
          status: isOffline ? 'Offline' : 'Online',
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function parseVendorOnusFromHtml(html, ponCount = 2) {
  if (!html) return [];
  const jsonOnus = parseVendorOnusFromJson(html, ponCount);
  if (jsonOnus.length > 0) return jsonOnus;

  const onus = [];
  const rowMatches = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  rowMatches.forEach((rowHtml, idx) => {
    const cleanText = rowHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const macMatch = cleanText.match(/([0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2})/);
    const snMatch = cleanText.match(/\b((?:ZTEG|HWTC|FHTT|CDTC|ALCL|VSOL|HSGQ|GPON)[0-9A-Za-z]{6,12}|[0-9A-Fa-f]{12,16})\b/);
    const identifier = macMatch ? macMatch[1] : (snMatch ? snMatch[1] : '');
    if (!identifier) return;

    const onuIdMatch = cleanText.match(/\b(\d+\/\d+\/(\d+):\d+)\b/);
    const ponMatch = cleanText.match(/(?:EPON|GPON|gpon-onu_|PON)\s*(?:\d+\/)*(\d+)/i);
    const ponNum = onuIdMatch ? onuIdMatch[2] : (ponMatch ? ponMatch[1] : String((idx % ponCount) + 1));

    const negNums = [...cleanText.matchAll(/(-\d{1,2}(?:\.\d{1,2})?)\s*(?:dBm)?/gi)].map((m) => parseFloat(m[1]));
    const rxPowerDbm = negNums.length > 0 ? negNums[negNums.length - 1] : -20.0;

    const cells = (rowHtml.match(/<td[\s\S]*?<\/td>/gi) || []).map((td) => td.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    const candidateName =
      cells.find((c) =>
        c &&
        !c.includes(identifier) &&
        !(onuIdMatch && c === onuIdMatch[1]) &&
        !/^-?\d+(?:\.\d+)?$/.test(c) &&
        !/^(online|offline|up|down|working|los|auth|unauth)$/i.test(c)
      ) || `ONU-${identifier.slice(-5)}`;

    const codePrefixMatch = candidateName.match(/^([A-Z0-9]{2,12})[-_]/i);
    const custCode = codePrefixMatch ? codePrefixMatch[1].toUpperCase() : `CUST-OLT-${100 + idx}`;

    onus.push({
      onuId: onuIdMatch ? onuIdMatch[1] : `PON0/${ponNum}:${idx + 1}`,
      code: custCode,
      name: candidateName,
      ponPort: `PON ${ponNum}`,
      mac: macMatch ? identifier.toUpperCase().replace(/-/g, ':') : identifier.toUpperCase(),
      rxPowerDbm: !isNaN(rxPowerDbm) ? rxPowerDbm : -20.0,
      status: /offline|down|los|dyinggasp/i.test(cleanText) ? 'Offline' : 'Online',
    });
  });

  // Fallback: beberapa OLT Hioso / HSGQ / C-Data merender daftar ONU lewat array JavaScript di <script>
  if (onus.length === 0) {
    const lines = html.split(/[\r\n;]+/);
    lines.forEach((line) => {
      const macMatch = line.match(/([0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2})/);
      if (!macMatch) return;
      const mac = macMatch[1].toUpperCase().replace(/-/g, ':');
      if (onus.some((o) => o.mac === mac)) return;

      const idx = onus.length;
      const rxMatch = line.match(/(-\d{1,2}(?:\.\d{1,2})?)/);
      const ponMatch = line.match(/(?:EPON|GPON|PON)\s*(?:\d+\/)*(\d+)/i);
      const ponNum = ponMatch ? ponMatch[1] : String((idx % ponCount) + 1);
      const quoted = [...line.matchAll(/['"]([^'"]{2,40})['"]/g)].map((m) => m[1].trim());
      const candidateName =
        quoted.find((q) => !q.includes(macMatch[1]) && !/^-\d/.test(q) && !/^(online|offline|up|down|\d+)$/i.test(q)) ||
        `ONU-${mac.slice(-5)}`;

      onus.push({
        onuId: `PON0/${ponNum}:${idx + 1}`,
        code: `CUST-OLT-${100 + idx}`,
        name: candidateName,
        ponPort: `PON ${ponNum}`,
        mac,
        rxPowerDbm: rxMatch ? parseFloat(rxMatch[1]) : -20.0,
        status: /offline|down|los/i.test(line) ? 'Offline' : 'Online',
      });
    });
  }

  return onus;
}

function stripAndReplyTelnetIac(socket, chunk) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  const out = [];
  const replies = [];
  let i = 0;

  while (i < buf.length) {
    if (buf[i] === 0xff && i + 1 < buf.length) {
      const cmd = buf[i + 1];
      if (cmd === 0xfa) {
        // Subnegotiation IAC SB ... IAC SE
        let end = i + 2;
        while (end + 1 < buf.length && !(buf[end] === 0xff && buf[end + 1] === 0xf0)) end++;
        i = end + 2;
        continue;
      }
      if ((cmd === 0xfb || cmd === 0xfc || cmd === 0xfd || cmd === 0xfe) && i + 2 < buf.length) {
        const opt = buf[i + 2];
        if (cmd === 0xfd) replies.push(0xff, 0xfc, opt); // DO -> WONT
        else if (cmd === 0xfb) replies.push(0xff, 0xfe, opt); // WILL -> DONT
        i += 3;
        continue;
      }
      i += 2;
      continue;
    }
    out.push(buf[i]);
    i++;
  }

  if (replies.length > 0 && socket && !socket.destroyed) {
    socket.write(Buffer.from(replies));
  }
  return Buffer.from(out)
    .toString('utf8')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

function normalizeCliMac(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (/^[0-9A-F]{4}\.[0-9A-F]{4}\.[0-9A-F]{4}$/.test(clean)) {
    const hex = clean.replace(/\./g, '');
    return hex.match(/.{2}/g).join(':');
  }
  return clean.replace(/-/g, ':');
}

function parseVendorOnusFromCli(text, ponCount = 8) {
  if (!text) return [];
  const byKey = new Map();
  let currentPon = '';
  const lines = String(text).split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const headerPon = line.match(/(?:epon|gpon|pon|olt)\s*(?:0\/)?(\d+)/i);
    if (headerPon && !/[0-9a-f]{2}[:-][0-9a-f]{2}/i.test(line) && !/[0-9a-f]{4}\.[0-9a-f]{4}/i.test(line)) {
      currentPon = headerPon[1];
    }

    const macColonMatch = line.match(/\b([0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2}(?::|-)[0-9A-Fa-f]{2})\b/);
    const macDotMatch = line.match(/\b([0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4})\b/);
    const snMatch = line.match(/\b((?:ZTEG|HWTC|FHTT|CDTC|ALCL|VSOL|HSGQ|GPON)[0-9A-Za-z]{6,12})\b/);
    const onuIdMatch = line.match(/\b(?:EPON|GPON|PON)?\s*(\d+\/(\d+)(?:\/(\d+))?:(\d+))\b/i);
    const onuSlashMatch = !onuIdMatch ? line.match(/^\s*(\d+)\/(\d+)\b/) : null;

    const rawId = macColonMatch ? macColonMatch[1] : (macDotMatch ? macDotMatch[1] : (snMatch ? snMatch[1] : ''));
    const negNums = [...line.matchAll(/(-\d{1,2}(?:\.\d{1,4})?)\b/g)]
      .map((m) => parseFloat(m[1]))
      .filter((v) => v <= -3 && v >= -45);
    const rxPower = negNums.length > 0 ? negNums[negNums.length - 1] : null;

    if (!rawId) {
      if (rxPower !== null) {
        const lookupKeys = [];
        if (onuIdMatch) lookupKeys.push(`ID:${onuIdMatch[1].toUpperCase()}`);
        if (onuSlashMatch) lookupKeys.push(`ID:PON0/${onuSlashMatch[1]}:${onuSlashMatch[2]}`);
        for (const lk of lookupKeys) {
          if (byKey.has(lk)) byKey.get(lk).rxPowerDbm = rxPower;
        }
      }
      continue;
    }

    const mac = normalizeCliMac(rawId);
    const ponNum = onuIdMatch
      ? (onuIdMatch[3] || onuIdMatch[2])
      : (onuSlashMatch ? onuSlashMatch[1] : (currentPon || String((byKey.size % Math.max(1, ponCount)) + 1)));
    const onuId = onuIdMatch
      ? onuIdMatch[1]
      : (onuSlashMatch ? `PON0/${onuSlashMatch[1]}:${onuSlashMatch[2]}` : `PON0/${ponNum}:${byKey.size + 1}`);
    const isOffline = /\b(offline|down|los|dyinggasp|inactive|unauth|initial)\b/i.test(line);

    const tokens = line.split(/\s+/).filter(Boolean);
    const macIdx = tokens.findIndex((t) => t === rawId);
    // Pada `show optical-diag <p>`: kolom 1 = PON/ONU, kolom 2 = ONU-Name, kolom 3 = MAC
    let nameToken = '';
    if (macIdx >= 2 && /^\d+\/\d+$/.test(tokens[0])) {
      nameToken = tokens.slice(1, macIdx).join(' ').trim();
    }
    if (!nameToken) {
      nameToken = tokens.find((t) =>
        t !== rawId &&
        (!onuIdMatch || !t.includes(onuIdMatch[1])) &&
        !/^-?\d+(?:\.\d+)?$/.test(t) &&
        !/^\d+\/\d+(?:\/\d+)?(?::\d+)?$/.test(t) &&
        !/^\d{4}\/\d{2}\/\d{2}$/.test(t) &&
        !/^\d{2}:\d{2}:\d{2}$/.test(t) &&
        !/^(up|down|online|offline|initial|los|auth|unauth|active|inactive|auto|manual|true|false|no-descripti\w*|n\/a|--|-)$/i.test(t) &&
        t.length >= 2
      ) || `ONU-${mac.slice(-5)}`;
    }

    const codePrefixMatch = nameToken.match(/^([A-Z0-9]{2,12})[-_]/i);
    const custCode = codePrefixMatch ? codePrefixMatch[1].toUpperCase() : `CUST-OLT-${100 + byKey.size}`;

    const entry = byKey.get(mac) || {
      onuId,
      code: custCode,
      name: nameToken,
      ponPort: `PON ${ponNum}`,
      mac,
      rxPowerDbm: rxPower !== null ? rxPower : -20.0,
      status: isOffline ? 'Offline' : 'Online',
    };
    if (rxPower !== null) entry.rxPowerDbm = rxPower;
    if (onuIdMatch || onuSlashMatch) entry.onuId = onuId;
    if (nameToken && (entry.name.startsWith('ONU-') || (macIdx >= 2 && nameToken.length > entry.name.length))) {
      entry.name = nameToken;
    }
    byKey.set(mac, entry);
    byKey.set(`ID:${entry.onuId.toUpperCase()}`, entry);
  }

  const unique = [];
  const seen = new Set();
  for (const val of byKey.values()) {
    if (!seen.has(val.mac)) {
      seen.add(val.mac);
      unique.push(val);
    }
  }
  return unique;
}

function probeTelnetAuth(host, port, username, password, opts = {}) {
  const timeoutMs = typeof opts === 'number' ? opts : (opts.timeoutMs || 8500);
  const fetchOnus = typeof opts === 'object' ? Boolean(opts.fetchOnus) : false;
  const brand = typeof opts === 'object' ? String(opts.brand || '').toLowerCase() : '';
  const ponCount = typeof opts === 'object' ? Math.min(16, Math.max(1, parseInt(opts.ponCount || '8', 10))) : 8;

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let buffer = '';
    let allOutput = '';
    let sentUser = false;
    let sentPass = false;
    let authenticated = false;
    let settled = false;
    let cmdQueue = [];
    let currentCmd = '';
    let idleTimer = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      socket.destroy();
      resolve(res);
    };

    const buildCommands = () => {
      const cmds = ['terminal length 0'];
      if (brand === 'hsgq' || !brand) {
        // HSGQ-XE08ID_IR_V3.3.3ID_Rel: masuk configure -> show onu-info all -> show optical-diag <1-8>
        cmds.push('configure', 'show onu-info all');
        for (let p = 1; p <= ponCount; p++) {
          cmds.push(`show optical-diag ${p}`);
        }
      } else {
        cmds.push('show onu info all', 'show onu-info all', 'show epon onu-info');
      }
      return cmds;
    };

    const commandsTried = [];
    const sendNextCommand = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (cmdQueue.length === 0) {
        const onus = parseVendorOnusFromCli(allOutput, ponCount);
        const snippet = allOutput.replace(/\s+/g, ' ').trim().slice(-180);
        return finish({
          authenticated: true,
          reason: `Terhubung & Terautentikasi via Telnet CLI${onus.length ? ` (${onus.length} ONU)` : ''}`,
          onus,
          debug: { mode: 'telnet', commandsTried, snippet },
        });
      }
      currentCmd = cmdQueue.shift();
      commandsTried.push(currentCmd);
      buffer = '';
      socket.write(`${currentCmd}\r\n`);
      idleTimer = setTimeout(sendNextCommand, 900);
    };

    socket.setTimeout(timeoutMs);
    socket.on('data', (chunk) => {
      const text = stripAndReplyTelnetIac(socket, chunk);
      buffer += text;
      allOutput += text;

      if (!sentUser && /(user\s*name|username|login|user|account)\s*:/i.test(buffer)) {
        sentUser = true;
        socket.write(`${username || 'admin'}\r\n`);
        buffer = '';
        return;
      }
      if (sentUser && !sentPass && /password\s*:/i.test(buffer)) {
        sentPass = true;
        socket.write(`${password || ''}\r\n`);
        buffer = '';
        return;
      }
      if (sentPass && !authenticated) {
        if (/(invalid|incorrect|failed|denied|bad password|authentication fail)/i.test(buffer)) {
          return finish({ authenticated: false, reason: 'Auth Telnet gagal (User/Password OLT salah)', onus: [] });
        }
        if (/[>#]\s*$/m.test(buffer)) {
          authenticated = true;
          if (!fetchOnus) {
            return finish({ authenticated: true, reason: 'Terhubung & Terautentikasi via Telnet CLI', onus: [] });
          }
          cmdQueue = buildCommands();
          if (/>\s*$/m.test(buffer)) {
            cmdQueue.unshift('enable');
          }
          sendNextCommand();
          return;
        }
      }
      if (authenticated) {
        if (/--\s*more\s*--|press any key/i.test(buffer)) {
          buffer = '';
          socket.write(' ');
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(sendNextCommand, 900);
          return;
        }
        if (currentCmd === 'enable' && /password\s*:/i.test(buffer)) {
          buffer = '';
          socket.write(`${password || ''}\r\n`);
          return;
        }
        if (/[>#]\s*$/m.test(buffer)) {
          sendNextCommand();
        }
      }
    });

    socket.on('timeout', () => {
      const snippet = allOutput.replace(/\s+/g, ' ').trim().slice(-180);
      if (authenticated) {
        const onus = fetchOnus ? parseVendorOnusFromCli(allOutput, ponCount) : [];
        return finish({ authenticated: true, reason: 'Telnet CLI merespons', onus, debug: { mode: 'telnet', commandsTried, snippet } });
      }
      if (sentPass) return finish({ authenticated: true, reason: 'Telnet CLI merespons', onus: [], debug: { mode: 'telnet', commandsTried, snippet } });
      finish({ authenticated: false, reason: 'Timeout menunggu prompt Telnet', onus: [], debug: { mode: 'telnet', snippet } });
    });
    socket.on('error', (err) => finish({ authenticated: false, reason: err.code || err.message, onus: [] }));
    socket.connect(port, host);
  });
}

function isBlockedHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h) return true;
  if (/^169\.254\./.test(h) || h === 'metadata.google.internal') return true;
  if (process.env.VERCEL && (h === 'localhost' || h === '0.0.0.0' || h === '::1' || /^127\./.test(h))) {
    return true;
  }
  return false;
}

async function handleOltSync(body) {
  const host = String(body.ip || '').trim();
  const port = parseInt(body.port || '80', 10);
  const username = String(body.username || '');
  const password = String(body.password || '');
  const ponCount = parseInt(body.ponCount || '2', 10);
  const brand = String(body.brand || 'Hioso').trim().toLowerCase();
  const protocol = String(body.protocol || '').trim().toLowerCase();

  if (!host || isNaN(port) || port < 1 || port > 65535 || isBlockedHost(host)) {
    return { status: 400, payload: { online: false, authenticated: false, reason: 'IP/Port tidak valid atau diblokir' } };
  }

  const isVercel = Boolean(process.env.VERCEL);
  const tcp = await checkTcpPort(host, port, isVercel ? 2000 : 2500);
  if (!tcp.online) {
    return {
      status: 200,
      payload: { online: false, authenticated: false, latencyMs: tcp.latencyMs, reason: tcp.reason, onus: [] },
    };
  }

  // Gunakan Telnet CLI hanya jika port memang Telnet (23/2323) atau protokol khusus CLI (bukan HTTP Web)
  const isTelnetCliOnly = port === 23 || port === 2323 || protocol === 'snmp / telnet cli' || protocol === 'telnet cli';
  if (isTelnetCliOnly && brand !== 'hioso') {
    const telnet = await probeTelnetAuth(host, port, username, password, {
      timeoutMs: isVercel ? 6500 : 9500,
      fetchOnus: true,
      brand,
      ponCount,
    });
    return {
      status: 200,
      payload: {
        online: true,
        authenticated: telnet.authenticated,
        latencyMs: tcp.latencyMs,
        reason: telnet.reason,
        onus: telnet.onus || [],
        debug: telnet.debug || { mode: 'telnet' },
      },
    };
  }

  const scheme = port === 443 || port === 8443 ? 'https' : 'http';
  const baseUrl = `${scheme}://${host}:${port}`;
  const fallbackPaths = VENDOR_HTTP_PATHS[brand] || VENDOR_HTTP_PATHS.default;
  const queue = ['/'];
  const visited = new Set();
  const cookieJar = [];
  const deadline = Date.now() + (isVercel ? 6500 : 7500);

  let authFailed = false;
  let authOk = false;
  const parsedOnus = [];
  const seenMacs = new Set();
  let formLoginTried = false;
  let addedFallback = false;

  const batchLimit = brand === 'hioso' ? 2 : 5;
  while (queue.length > 0 && visited.size < 25 && Date.now() < deadline) {
    const batch = [];
    while (queue.length > 0 && batch.length < batchLimit && visited.size + batch.length < 25) {
      const p = queue.shift();
      if (p && !visited.has(p)) {
        visited.add(p);
        batch.push(p);
      }
    }
    if (batch.length === 0) break;

    const responses = await Promise.all(
      batch.map(async (p) => {
        let r = await httpGetWithAuth(`${baseUrl}${p}`, username, password, 3000, cookieJar);
        // Hioso GoAhead-Webs sering membalas 401 "Already Logout!" pada hit pertama; retry 1x
        if (r.statusCode === 401 && /already\s*logout/i.test(r.body || '')) {
          r = await httpGetWithAuth(`${baseUrl}${p}`, username, password, 3000, cookieJar);
        }
        return r;
      })
    );

    for (const resp of responses) {
      if (resp.statusCode === 401 || resp.statusCode === 403) {
        if (!authOk) authFailed = true;
        continue;
      }
      if (resp.statusCode >= 200 && resp.statusCode < 400) {
        authOk = true;
        authFailed = false;
        if (!formLoginTried && /type\s*=\s*['"]?password/i.test(resp.body)) {
          formLoginTried = true;
          await tryFormLogin(baseUrl, resp.body, username, password, cookieJar);
        }

        const discovered = discoverOltLinks(resp.body);
        discovered.forEach((lnk) => {
          if (!visited.has(lnk) && queue.length < 30) queue.push(lnk);
        });

        const found = parseVendorOnusFromHtml(resp.body, ponCount);
        found.forEach((onu) => {
          const key = `${onu.mac}|${onu.onuId}`;
          if (!seenMacs.has(key)) {
            seenMacs.add(key);
            parsedOnus.push(onu);
          }
        });
      }
    }

    if (authFailed && !authOk) break;
    if (queue.length === 0 && parsedOnus.length === 0 && !addedFallback) {
      addedFallback = true;
      fallbackPaths.forEach((fp) => {
        if (!visited.has(fp)) queue.push(fp);
      });
    }
  }

  if (authFailed) {
    return {
      status: 200,
      payload: {
        online: true,
        authenticated: false,
        latencyMs: tcp.latencyMs,
        reason: 'Auth gagal (User/Password OLT salah)',
        onus: [],
      },
    };
  }

  return {
    status: 200,
    payload: {
      online: true,
      authenticated: authOk,
      latencyMs: tcp.latencyMs,
      reason: authOk ? `Terhubung & Terautentikasi (${brand.toUpperCase()})` : 'Port terbuka (HTTP tidak merespons)',
      onus: parsedOnus,
      debug: { mode: 'http', visited: Array.from(visited).slice(0, 12) },
    },
  };
}

function telnetRenameOnu(host, port, username, password, { ponNum, onuIdx, newName, timeoutMs = 8000 }) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let buffer = '';
    let allOutput = '';
    let sentUser = false;
    let sentPass = false;
    let authenticated = false;
    let settled = false;
    let cmdQueue = [];
    let currentCmd = '';
    let idleTimer = null;
    let renameAccepted = false;
    const safeName = String(newName || '').replace(/[\r\n"']/g, '').trim().slice(0, 32);

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      socket.destroy();
      resolve(res);
    };

    const sendNext = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (cmdQueue.length === 0) {
        const snippet = allOutput.replace(/\s+/g, ' ').trim().slice(-160);
        return finish({
          ok: true,
          appliedToOlt: renameAccepted,
          reason: renameAccepted
            ? `Nama ONU ${ponNum}/${onuIdx} berhasil diubah di OLT menjadi "${safeName}"`
            : 'Tersimpan di sistem; firmware OLT menolak perintah ubah nama via Telnet CLI (gunakan Web GUI OLT)',
          snippet,
        });
      }
      currentCmd = cmdQueue.shift();
      buffer = '';
      socket.write(`${currentCmd}\r\n`);
      idleTimer = setTimeout(sendNext, 800);
    };

    socket.setTimeout(timeoutMs);
    socket.on('data', (chunk) => {
      const text = stripAndReplyTelnetIac(socket, chunk);
      buffer += text;
      allOutput += text;

      if (!sentUser && /(user\s*name|username|login|user|account)\s*:/i.test(buffer)) {
        sentUser = true;
        socket.write(`${username || 'admin'}\r\n`);
        buffer = '';
        return;
      }
      if (sentUser && !sentPass && /password\s*:/i.test(buffer)) {
        sentPass = true;
        socket.write(`${password || ''}\r\n`);
        buffer = '';
        return;
      }
      if (sentPass && !authenticated) {
        if (/(invalid|incorrect|failed|denied|bad password|authentication fail)/i.test(buffer)) {
          return finish({ ok: false, appliedToOlt: false, reason: 'Auth Telnet gagal (User/Password OLT salah)' });
        }
        if (/[>#]\s*$/m.test(buffer)) {
          authenticated = true;
          cmdQueue = [
            ...(/>\s*$/m.test(buffer) ? ['enable'] : []),
            'configure',
            `interface epon ${ponNum}`,
            `onu ${onuIdx}`,
            `name ${safeName}`,
            `onu-name ${safeName}`,
            `description ${safeName}`,
            'exit',
            'exit',
            `onu-name ${ponNum}/${onuIdx} ${safeName}`,
            'save',
          ];
          sendNext();
          return;
        }
      }
      if (authenticated) {
        if (currentCmd === 'enable' && /password\s*:/i.test(buffer)) {
          buffer = '';
          socket.write(`${password || ''}\r\n`);
          return;
        }
        if (/[>#]\s*$/m.test(buffer)) {
          const isRenameCmd = /^(name |onu-name |description )/i.test(currentCmd);
          if (isRenameCmd && !/(unknown command|invalid|incomplete|error|fail)/i.test(buffer)) {
            renameAccepted = true;
          }
          sendNext();
        }
      }
    });

    socket.on('timeout', () => finish({
      ok: authenticated,
      appliedToOlt: renameAccepted,
      reason: authenticated ? 'Timeout saat mengirim perintah rename ke OLT' : 'Timeout menunggu prompt Telnet',
    }));
    socket.on('error', (err) => finish({ ok: false, appliedToOlt: false, reason: err.code || err.message }));
    socket.connect(port, host);
  });
}

async function handleOltRenameOnu(body) {
  const host = String(body.ip || '').trim();
  const port = parseInt(body.port || '80', 10);
  const username = String(body.username || '');
  const password = String(body.password || '');
  const brand = String(body.brand || '').trim().toLowerCase();
  const protocol = String(body.protocol || '').trim().toLowerCase();
  const newName = String(body.newName || '').trim();
  const onuId = String(body.onuId || '').trim();

  if (!host || isNaN(port) || port < 1 || port > 65535 || isBlockedHost(host) || !newName) {
    return { status: 400, payload: { ok: false, appliedToOlt: false, reason: 'Parameter rename ONU tidak valid' } };
  }

  const m = onuId.match(/(\d+):(\d+)$/) || onuId.match(/(\d+)\/(\d+)$/);
  const ponNum = m ? m[1] : '1';
  const onuIdx = m ? m[2] : '1';

  const isTelnetCliOnly = port === 23 || port === 2323 || protocol === 'snmp / telnet cli' || protocol === 'telnet cli';
  if (!isTelnetCliOnly || brand === 'hioso') {
    return {
      status: 200,
      payload: {
        ok: true,
        appliedToOlt: false,
        reason: 'Tersimpan di sistem (ubah nama langsung ke OLT Web belum didukung otomatis untuk protokol HTTP)',
      },
    };
  }

  const res = await telnetRenameOnu(host, port, username, password, {
    ponNum,
    onuIdx,
    newName,
    timeoutMs: process.env.VERCEL ? 6500 : 8500,
  });
  return { status: 200, payload: res };
}

async function handleCheckOlt(hostParam, portParam) {
  const host = String(hostParam || '').trim();
  const port = parseInt(portParam || '80', 10);

  if (!host || isNaN(port) || port < 1 || port > 65535 || isBlockedHost(host)) {
    return { status: 400, payload: { online: false, reason: 'IP/Port tidak valid atau diblokir' } };
  }

  const result = await checkTcpPort(host, port, 2500);
  return { status: 200, payload: result };
}

async function handleResolveGmaps(target) {
  if (!target) {
    return { status: 400, payload: { error: 'Missing url parameter' } };
  }

  try {
    const parsed = new URL(target);
    const allowedHosts = [
      'maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com',
      'maps.google.co.id', 'www.google.co.id', 'google.co.id'
    ];
    if (!allowedHosts.includes(parsed.hostname.toLowerCase())) {
      return { status: 400, payload: { error: 'Host not allowed' } };
    }
    const result = await fetchFollowRedirects(target);
    return { status: 200, payload: result };
  } catch (err) {
    return { status: 500, payload: { error: err.message } };
  }
}

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.statusCode = status;
  if (status === 204) {
    return res.end();
  }
  return res.end(JSON.stringify(payload));
}

module.exports = {
  readJsonBody,
  handleOltSync,
  handleOltRenameOnu,
  handleCheckOlt,
  handleResolveGmaps,
  sendJson,
};
