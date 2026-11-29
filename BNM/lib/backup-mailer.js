const https = require('https');
const net = require('net');
const tls = require('tls');
const { loadAppStateFromSupabase, saveAppStateToSupabase } = require('./supabase');

function buildFullBackupPayload(state, trigger = 'manual') {
  const s = state && typeof state === 'object' ? state : {};
  const assets = s.assets && typeof s.assets === 'object' ? s.assets : {};
  const customers = Array.isArray(assets.customers) ? assets.customers : [];
  const odps = Array.isArray(assets.odps) ? assets.odps : [];
  const odcs = Array.isArray(assets.odcs) ? assets.odcs : [];
  const jointboxes = Array.isArray(assets.jointboxes) ? assets.jointboxes : [];
  const pops = Array.isArray(assets.pops) ? assets.pops : [];
  const cables = Array.isArray(assets.cables) ? assets.cables : [];
  const olts = Array.isArray(s.olts) ? s.olts : [];
  const users = Array.isArray(s.users) ? s.users : [];
  const areas = Array.isArray(s.areas) ? s.areas : [];
  const approvals = Array.isArray(s.approvals) ? s.approvals : [];
  const auditLogs = Array.isArray(s.auditLogs) ? s.auditLogs : [];

  return {
    meta: {
      app: 'BNM - Barada Network Maps',
      version: '1.0',
      exportedAt: new Date().toISOString(),
      trigger,
      counts: {
        customers: customers.length,
        odps: odps.length,
        odcs: odcs.length,
        jointboxes: jointboxes.length,
        pops: pops.length,
        cables: cables.length,
        olts: olts.length,
        users: users.length,
        areas: areas.length,
        approvals: approvals.length,
        auditLogs: auditLogs.length,
      },
    },
    data: {
      areas,
      assets: { customers, odps, odcs, jointboxes, pops, cables },
      olts,
      users,
      approvals,
      auditLogs,
      markerIcons: s.markerIcons || {},
      backupSettings: s.backupSettings || {},
    },
  };
}

function formatBackupHtmlSummary(payload) {
  const c = payload.meta.counts;
  return `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;color:#1e293b;">
      <h2 style="margin:0 0 6px;color:#2563eb;">BNM — Backup Data Sistem</h2>
      <p style="margin:0 0 16px;font-size:13px;color:#64748b;">
        Waktu: <b>${payload.meta.exportedAt}</b> • Mode: <b>${payload.meta.trigger}</b>
      </p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <tr><td style="padding:6px 0;border-bottom:1px solid #f1f5f9;">Pelanggan</td><td style="text-align:right;font-weight:700;">${c.customers}</td></tr>
        <tr><td style="padding:6px 0;border-bottom:1px solid #f1f5f9;">ODP / ODC / Joint Box / POP</td><td style="text-align:right;font-weight:700;">${c.odps} / ${c.odcs} / ${c.jointboxes} / ${c.pops}</td></tr>
        <tr><td style="padding:6px 0;border-bottom:1px solid #f1f5f9;">Jalur Kabel</td><td style="text-align:right;font-weight:700;">${c.cables}</td></tr>
        <tr><td style="padding:6px 0;border-bottom:1px solid #f1f5f9;">Integrasi OLT</td><td style="text-align:right;font-weight:700;">${c.olts}</td></tr>
        <tr><td style="padding:6px 0;border-bottom:1px solid #f1f5f9;">Akun User &amp; RBAC</td><td style="text-align:right;font-weight:700;">${c.users}</td></tr>
        <tr><td style="padding:6px 0;border-bottom:1px solid #f1f5f9;">Scope Wilayah</td><td style="text-align:right;font-weight:700;">${c.areas}</td></tr>
        <tr><td style="padding:6px 0;">Approval &amp; Audit Log</td><td style="text-align:right;font-weight:700;">${c.approvals} / ${c.auditLogs}</td></tr>
      </table>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b;">
        File JSON lengkap terlampir pada email ini. Simpan file tersebut sebagai arsip pemulihan sistem BNM.
      </p>
    </div>
  `;
}

function sendViaResend({ apiKey, from, to, subject, html, attachmentName, attachmentContent }) {
  return new Promise((resolve) => {
    const body = JSON.stringify({
      from: from || 'BNM Backup <onboarding@resend.dev>',
      to: [to],
      subject,
      html,
      attachments: [
        {
          filename: attachmentName,
          content: Buffer.from(attachmentContent, 'utf8').toString('base64'),
        },
      ],
    });

    const req = https.request(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let parsed = {};
          try { parsed = raw ? JSON.parse(raw) : {}; } catch {}
          if (res.statusCode >= 200 && res.statusCode < 300) {
            return resolve({ ok: true, provider: 'resend', id: parsed.id || '' });
          }
          resolve({ ok: false, error: parsed.message || parsed.error || `Resend HTTP ${res.statusCode}` });
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.setTimeout(8000, () => { req.destroy(); resolve({ ok: false, error: 'Resend timeout' }); });
    req.write(body);
    req.end();
  });
}

function buildMimeMessage({ from, to, subject, html, attachmentName, attachmentContent }) {
  const boundary = `----BNMBackup_${Date.now().toString(36)}`;
  const b64Json = Buffer.from(attachmentContent, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    html,
    '',
    `--${boundary}`,
    `Content-Type: application/json; name="${attachmentName}"`,
    `Content-Disposition: attachment; filename="${attachmentName}"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64Json,
    '',
    `--${boundary}--`,
    '.',
  ].join('\r\n');
}

function sendViaSmtp({ host, port, user, pass, from, to, subject, html, attachmentName, attachmentContent }) {
  return new Promise((resolve) => {
    const useTls = Number(port) === 465;
    let socket = useTls
      ? tls.connect({ host, port: Number(port) || 465, servername: host })
      : net.connect({ host, port: Number(port) || 587 });

    let step = 0;
    let buffer = '';
    let finished = false;
    const done = (result) => {
      if (finished) return;
      finished = true;
      try { socket.end(); } catch {}
      resolve(result);
    };

    const mime = buildMimeMessage({ from: from || user, to, subject, html, attachmentName, attachmentContent });

    const attachHandlers = (sock) => {
      sock.setEncoding('utf8');
      sock.setTimeout(8000, () => done({ ok: false, error: 'SMTP timeout' }));
      sock.on('error', (err) => done({ ok: false, error: err.message }));
      sock.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line || /^\d{3}-/.test(line)) continue;
          const code = parseInt(line.slice(0, 3), 10);
          if (code >= 400) {
            return done({ ok: false, error: `SMTP ${line}` });
          }
          if (step === 0 && code === 220) {
            step = 1;
            sock.write(`EHLO bnm-backup.local\r\n`);
          } else if (step === 1 && code === 250) {
            if (!useTls && Number(port) === 587) {
              step = 10;
              sock.write('STARTTLS\r\n');
            } else {
              step = 2;
              sock.write('AUTH LOGIN\r\n');
            }
          } else if (step === 10 && code === 220) {
            const upgraded = tls.connect({ socket: sock, servername: host });
            socket = upgraded;
            attachHandlers(upgraded);
            step = 11;
            upgraded.write(`EHLO bnm-backup.local\r\n`);
            return;
          } else if (step === 11 && code === 250) {
            step = 2;
            sock.write('AUTH LOGIN\r\n');
          } else if (step === 2 && code === 334) {
            step = 3;
            sock.write(Buffer.from(user, 'utf8').toString('base64') + '\r\n');
          } else if (step === 3 && code === 334) {
            step = 4;
            sock.write(Buffer.from(pass, 'utf8').toString('base64') + '\r\n');
          } else if (step === 4 && code === 235) {
            step = 5;
            sock.write(`MAIL FROM:<${user}>\r\n`);
          } else if (step === 5 && code === 250) {
            step = 6;
            sock.write(`RCPT TO:<${to}>\r\n`);
          } else if (step === 6 && code === 250) {
            step = 7;
            sock.write('DATA\r\n');
          } else if (step === 7 && code === 354) {
            step = 8;
            sock.write(mime + '\r\n');
          } else if (step === 8 && code === 250) {
            step = 9;
            sock.write('QUIT\r\n');
            done({ ok: true, provider: 'smtp' });
          }
        }
      });
    };

    attachHandlers(socket);
  });
}

function getMailerConfig() {
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  const smtpHost = String(process.env.SMTP_HOST || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').trim();
  const from = String(process.env.BACKUP_EMAIL_FROM || smtpUser || '').trim();
  const defaultTo = String(process.env.BACKUP_EMAIL_TO || '').trim();

  if (resendKey) {
    return { configured: true, provider: 'resend', resendKey, from, defaultTo };
  }
  if (smtpHost && smtpUser && smtpPass) {
    return { configured: true, provider: 'smtp', smtpHost, smtpPort, smtpUser, smtpPass, from, defaultTo };
  }
  return { configured: false, defaultTo };
}

async function handleEmailBackup({ method = 'GET', body = {}, authHeader = '' } = {}) {
  const isCron = method === 'GET';
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  if (isCron && cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return { status: 401, payload: { ok: false, error: 'Unauthorized Cron' } };
  }

  const supaRes = await loadAppStateFromSupabase();
  const supaState = (supaRes && supaRes.payload && supaRes.payload.state) || null;
  const state = (body && body.snapshot && typeof body.snapshot === 'object')
    ? body.snapshot
    : (supaState || {});

  const settings = (state.backupSettings && typeof state.backupSettings === 'object') ? state.backupSettings : {};
  if (isCron) {
    if (settings.enabled === false) {
      return { status: 200, payload: { ok: true, skipped: true, reason: 'Backup otomatis sedang nonaktif' } };
    }
    if (settings.schedule === 'weekly' && settings.lastBackupAt) {
      const elapsedMs = Date.now() - new Date(settings.lastBackupAt).getTime();
      if (!isNaN(elapsedMs) && elapsedMs < 6.5 * 24 * 60 * 60 * 1000) {
        return { status: 200, payload: { ok: true, skipped: true, reason: 'Belum masuk jadwal mingguan' } };
      }
    }
  }

  const mailer = getMailerConfig();
  const targetTo = String((body && body.to) || settings.emailTo || mailer.defaultTo || '').trim();
  if (!targetTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetTo)) {
    return {
      status: 400,
      payload: { ok: false, error: 'Email tujuan backup belum diisi atau tidak valid.' },
    };
  }

  if (!mailer.configured) {
    return {
      status: 400,
      payload: {
        ok: false,
        configured: false,
        error: 'Provider email belum diset di Vercel (tambahkan RESEND_API_KEY atau SMTP_HOST/SMTP_USER/SMTP_PASS).',
      },
    };
  }

  const trigger = isCron ? 'auto-cron' : 'manual-ui';
  const backupPayload = buildFullBackupPayload(state, trigger);
  const stamp = backupPayload.meta.exportedAt.slice(0, 16).replace(/[:T]/g, '-');
  const attachmentName = `BNM_Backup_${stamp}.json`;
  const attachmentContent = JSON.stringify(backupPayload, null, 2);
  const subject = `[BNM Backup] Sistem GIS, Pelanggan, OLT & User (${backupPayload.meta.exportedAt.slice(0, 10)})`;
  const html = formatBackupHtmlSummary(backupPayload);

  const sendResult = mailer.provider === 'resend'
    ? await sendViaResend({ apiKey: mailer.resendKey, from: mailer.from, to: targetTo, subject, html, attachmentName, attachmentContent })
    : await sendViaSmtp({ host: mailer.smtpHost, port: mailer.smtpPort, user: mailer.smtpUser, pass: mailer.smtpPass, from: mailer.from, to: targetTo, subject, html, attachmentName, attachmentContent });

  if (!sendResult.ok) {
    return { status: 502, payload: { ok: false, error: sendResult.error || 'Gagal mengirim email backup' } };
  }

  const updatedAt = backupPayload.meta.exportedAt;
  if (supaState) {
    const nextState = {
      ...supaState,
      backupSettings: {
        ...(supaState.backupSettings || {}),
        emailTo: targetTo,
        lastBackupAt: updatedAt,
        lastBackupStatus: 'success',
        lastBackupTrigger: trigger,
      },
    };
    await saveAppStateToSupabase(nextState).catch(() => {});
  }

  return {
    status: 200,
    payload: {
      ok: true,
      provider: sendResult.provider,
      to: targetTo,
      fileName: attachmentName,
      sentAt: updatedAt,
      counts: backupPayload.meta.counts,
    },
  };
}

module.exports = {
  buildFullBackupPayload,
  buildMimeMessage,
  formatBackupHtmlSummary,
  handleEmailBackup,
};
