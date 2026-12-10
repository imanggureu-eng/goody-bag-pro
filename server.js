// GOODY BAG PRO — Render-ready starter (Node.js 20+)
const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;

// Lightweight per-process throttling. Render free instances may restart, so this
// is a basic guardrail, not a substitute for a provider quota or WAF.
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 60_000;
  const limit = 8;
  const record = hits.get(ip) || { start: now, count: 0 };
  if (now - record.start >= windowMs) { record.start = now; record.count = 0; }
  record.count += 1;
  hits.set(ip, record);
  if (record.count > limit) return res.status(429).json({ error: 'Terlalu banyak pencarian. Tunggu sekitar 1 menit lalu coba lagi.' });
  // Periodic cleanup of stale entries
  if (hits.size > 1000) for (const [key, value] of hits) if (now - value.start > windowMs * 2) hits.delete(key);
  next();
}

app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    integration: 'tiktok-live-connector',
    connectorInstalled: true,
    eulerStreamKeyConfigured: Boolean(process.env.EULERSTREAM_API_KEY),
    note: 'Pencarian menggunakan library tidak resmi; akses dan hasil dapat berubah atau dibatasi.'
  });
});

app.get('/api/live/:username', rateLimit, async (req, res) => {
  const username = String(req.params.username || '').replace(/^@/, '').trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) {
    return res.status(400).json({ error: 'Format username tidak valid. Gunakan huruf, angka, titik, atau garis bawah.' });
  }

  let connection;
  try {
    // ESM-only dependency is dynamically imported from this CommonJS server.
    const { TikTokLiveConnection } = await import('tiktok-live-connector');
    const options = { fetchRoomInfoOnConnect: false };
    if (process.env.EULERSTREAM_API_KEY) options.signApiKey = process.env.EULERSTREAM_API_KEY;
    connection = new TikTokLiveConnection(username, options);

    const isLive = await connection.fetchIsLive(username);
    let roomInfo = null;
    if (isLive) {
      try { roomInfo = await connection.fetchRoomInfo(); } catch (_) { /* LIVE status may still be known */ }
    }

    const owner = roomInfo?.owner || roomInfo?.user || {};
    const room = roomInfo?.room_info || roomInfo?.roomInfo || roomInfo || {};
    const title = roomInfo?.title || room?.title || room?.description || roomInfo?.share_info?.share_title || null;
    const viewers = roomInfo?.user_count ?? roomInfo?.viewer_count ?? room?.user_count ?? room?.viewer_count ?? room?.total_user ?? null;

    return res.json({
      username,
      isLive: Boolean(isLive),
      title: title || null,
      viewerCount: Number.isFinite(Number(viewers)) && viewers !== null ? Number(viewers) : null,
      displayName: owner?.nickname || owner?.display_name || null,
      source: 'TikTok-Live-Connector (unofficial)',
      updatedAt: new Date().toISOString(),
      detailAvailable: Boolean(roomInfo),
      note: 'Jika judul atau jumlah penonton null, data tersebut tidak tersedia pada respons yang diterima.'
    });
  } catch (err) {
    const msg = String(err?.message || 'Permintaan ke TikTok gagal');
    const rate = /rate.?limit|429|too many/i.test(msg);
    return res.status(rate ? 429 : 502).json({
      error: rate
        ? 'Sumber membatasi permintaan. Tunggu beberapa saat dan coba lagi.'
        : 'Tidak berhasil mengambil data LIVE dari TikTok. Bisa jadi username tidak ditemukan, TikTok membatasi akses, atau layanan signing sedang bermasalah.',
      detail: process.env.NODE_ENV === 'development' ? msg : undefined
    });
  }
});

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, () => console.log(`GOODY BAG PRO listening on port ${PORT}`));
