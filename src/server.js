import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { config } from './config.js';
import { runSync } from './sync.js';
import {
  applyDisplaySettings,
  closeStorage,
  deleteMediaFile,
  getCacheStats,
  getMediaFilePath,
  isDatabaseEnabled,
  readDisplaySettings,
  readPropertiesData,
  readSyncHistory,
  readVideosConfig,
  saveMediaFile,
  writeDisplaySettings,
  writeVideosConfig,
} from './storage.js';

const app = express();
app.use(express.json());

let activeSyncPromise = null;

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorizedAdmin(req) {
  if (!config.auth.password) return true;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  } catch {
    return false;
  }
  const sep = decoded.indexOf(':');
  if (sep === -1) return false;
  const user = decoded.slice(0, sep);
  const pass = decoded.slice(sep + 1);
  return timingSafeMatch(user, config.auth.user) && timingSafeMatch(pass, config.auth.password);
}

function requireAdminAuth(req, res, next) {
  if (isAuthorizedAdmin(req)) {
    next();
    return;
  }
  res.setHeader('WWW-Authenticate', 'Basic realm="Habiestilo Dashboard"');
  res.status(401).json({ error: 'Autenticação necessária.' });
}

function triggerSync(options = {}) {
  if (!activeSyncPromise) {
    activeSyncPromise = runSync(options).finally(() => {
      activeSyncPromise = null;
    });
  }
  return activeSyncPromise;
}

// Allow Xopvision / Tizen WebView / iframe embedding and cross-origin reads
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Cache-Control, Authorization');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

app.use('/api', (req, res, next) => {
  if (!req.path.startsWith('/media/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

const MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function getLisbonDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const monthIdx = Math.max(0, Math.min(11, Number.parseInt(map.month, 10) - 1));
  return {
    dateStr: `${map.year}/${map.month}/${map.day}`,
    monthLabel: `${MONTHS_PT[monthIdx]} ${map.year}`,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    storage: isDatabaseEnabled() ? 'postgres' : 'json',
    authEnabled: Boolean(config.auth.password),
    sheetsConfigured: Boolean(config.sheets.webhookUrl),
    cached: getCacheStats(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/config', (_req, res) => {
  res.json(config.display);
});

app.get('/api/version', async (_req, res) => {
  try {
    const [data, settings, videosConfig] = await Promise.all([
      readPropertiesData(),
      readDisplaySettings(),
      readVideosConfig(),
    ]);
    const version = `${data?.syncedAt || ''}|${settings.updatedAt || ''}|${videosConfig.updatedAt || ''}`;
    res.json({ version });
  } catch {
    res.status(500).json({ error: 'Erro ao ler versão.' });
  }
});

app.get('/api/properties', async (req, res) => {
  try {
    const includeInactive = req.query.includeInactive === '1';
    if (includeInactive && config.auth.password && !isAuthorizedAdmin(req)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Habiestilo Dashboard"');
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }

    const data = await readPropertiesData();
    if (!data) {
      res.json({
        source: config.siteUrl,
        syncedAt: null,
        version: null,
        count: 0,
        activeCount: 0,
        totalCount: 0,
        needsSync: true,
        properties: [],
      });
      return;
    }

    const [settings, videosConfig] = await Promise.all([
      readDisplaySettings(),
      readVideosConfig(),
    ]);
    const orderedAll = applyDisplaySettings(data.properties || [], settings);
    const visible = includeInactive ? orderedAll : orderedAll.filter((p) => p.isActive);
    const activeCount = orderedAll.filter((p) => p.isActive).length;
    const activeVideos = (videosConfig.items || [])
      .filter((v) => v.active !== false && Number(v.timesPerCycle) > 0)
      .map((v) => ({
        id: v.id,
        title: v.title,
        url: `/api/media/${encodeURIComponent(v.id)}`,
        timesPerCycle: Math.max(1, Number(v.timesPerCycle) || 1),
      }));

    res.json({
      ...data,
      version: `${data.syncedAt || ''}|${settings.updatedAt || ''}|${videosConfig.updatedAt || ''}`,
      settingsUpdatedAt: settings.updatedAt,
      count: visible.length,
      activeCount,
      totalCount: orderedAll.length,
      properties: visible,
      videos: activeVideos,
    });
  } catch {
    res.status(500).json({ error: 'Erro ao ler dados dos imóveis.' });
  }
});

app.put('/api/properties/order', requireAdminAuth, async (req, res) => {
  try {
    const requestedOrder = req.body?.order;
    if (!Array.isArray(requestedOrder)) {
      res.status(400).json({ ok: false, error: 'Campo "order" deve ser um array de IDs.' });
      return;
    }

    const numericOrder = requestedOrder
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id));

    const current = await readDisplaySettings();
    const saved = await writeDisplaySettings({
      ...current,
      order: numericOrder,
    });

    res.json({ ok: true, order: saved.order, settingsUpdatedAt: saved.updatedAt });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.patch('/api/properties/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const propertyId = Number(req.params.id);
    if (!Number.isFinite(propertyId)) {
      res.status(400).json({ ok: false, error: 'ID de imóvel inválido.' });
      return;
    }

    if (typeof req.body?.active !== 'boolean') {
      res.status(400).json({ ok: false, error: 'Campo "active" deve ser booleano.' });
      return;
    }

    const current = await readDisplaySettings();
    const inactiveSet = new Set(current.inactiveIds);
    if (req.body.active) {
      inactiveSet.delete(propertyId);
    } else {
      inactiveSet.add(propertyId);
    }

    const saved = await writeDisplaySettings({
      ...current,
      inactiveIds: [...inactiveSet],
    });

    res.json({
      ok: true,
      id: propertyId,
      active: req.body.active,
      inactiveIds: saved.inactiveIds,
      settingsUpdatedAt: saved.updatedAt,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/sync-history', requireAdminAuth, async (_req, res) => {
  try {
    const list = await readSyncHistory();
    res.json({ latest: list[0] || null, history: list });
  } catch {
    res.status(500).json({ error: 'Erro ao ler histórico de sincronizações.' });
  }
});

app.post('/api/sync', requireAdminAuth, async (req, res) => {
  try {
    const options = {};
    if (typeof req.body?.businessFilter === 'string') {
      options.businessFilter = req.body.businessFilter;
    }
    if (Number.isFinite(Number(req.body?.limit)) && Number(req.body.limit) > 0) {
      options.limit = Number(req.body.limit);
    }
    if (Number.isFinite(Number(req.body?.maxPhotos)) && Number(req.body.maxPhotos) > 0) {
      options.maxPhotos = Number(req.body.maxPhotos);
    }

    const result = await triggerSync(options);
    res.json({
      ok: true,
      syncedAt: result.syncedAt,
      count: result.count,
      totalFetched: result.totalFetched,
      diff: result.diff,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/export-sheets', requireAdminAuth, async (req, res) => {
  try {
    if (!config.sheets.webhookUrl) {
      res.status(400).json({
        ok: false,
        error:
          'Google Sheets não configurado. Adicione a variável SHEETS_WEBHOOK_URL no Render (ou .env.local).',
      });
      return;
    }

    const data = await readPropertiesData();
    if (!data || !Array.isArray(data.properties)) {
      res.status(400).json({
        ok: false,
        error: 'Sem imóveis carregados para exportar. Execute uma sincronização primeiro.',
      });
      return;
    }

    const settings = await readDisplaySettings();
    const orderedAll = applyDisplaySettings(data.properties, settings);
    const activeProperties = orderedAll
      .filter((p) => p.isActive)
      .map((p) => ({
        url: p.url || '',
        reference: p.reference || '',
        title: p.title || '',
      }));

    const { dateStr, monthLabel } = getLisbonDateParts();
    const requestedMonth =
      typeof req.body?.monthLabel === 'string' && req.body.monthLabel.trim()
        ? req.body.monthLabel.trim()
        : monthLabel;

    const payload = {
      secret: config.sheets.webhookSecret || '',
      monthLabel: requestedMonth,
      dateStr,
      properties: activeProperties,
    };

    const response = await fetch(config.sheets.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
    });

    const rawText = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      res.status(502).json({
        ok: false,
        error:
          'Resposta inválida do Google Apps Script. Verifique se a Aplicação Web está publicada com acesso "Qualquer pessoa".',
      });
      return;
    }

    if (!response.ok || !parsed.ok) {
      res.status(502).json({
        ok: false,
        error: parsed.error || `Erro ao escrever no Google Sheets (HTTP ${response.status}).`,
      });
      return;
    }

    res.json(parsed);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

const MAX_VIDEO_BYTES = 40 * 1024 * 1024; // 40 MB
const videoUploadParser = express.raw({
  type: ['video/mp4', 'application/octet-stream'],
  limit: '42mb',
});

app.get('/api/media/:id', async (req, res) => {
  try {
    const filePath = await getMediaFilePath(req.params.id);
    if (!filePath) {
      res.status(404).json({ error: 'Vídeo não encontrado.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(filePath);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/videos', requireAdminAuth, async (_req, res) => {
  try {
    const videosConfig = await readVideosConfig();
    const items = (videosConfig.items || []).map((v) => ({
      ...v,
      url: `/api/media/${encodeURIComponent(v.id)}`,
    }));
    res.json({
      ok: true,
      items,
      updatedAt: videosConfig.updatedAt,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/videos', requireAdminAuth, videoUploadParser, async (req, res) => {
  try {
    const buffer = req.body;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      res.status(400).json({ ok: false, error: 'Ficheiro de vídeo vazio ou inválido.' });
      return;
    }
    if (buffer.length > MAX_VIDEO_BYTES) {
      res.status(413).json({
        ok: false,
        error: 'O vídeo excede o limite de 40 MB. Comprima o MP4 antes de carregar.',
      });
      return;
    }

    const rawFilename = String(req.query.filename || 'video.mp4').trim();
    const cleanFilename = rawFilename.replace(/[^\w.\-\s()]/g, '').slice(0, 120) || 'video.mp4';
    const rawTitle = String(req.query.title || '').trim();
    const title = (rawTitle || cleanFilename.replace(/\.mp4$/i, '')).slice(0, 100) || 'Vídeo';
    const parsedTimes = Number.parseInt(String(req.query.timesPerCycle || '1'), 10);
    const timesPerCycle = Number.isFinite(parsedTimes)
      ? Math.max(1, Math.min(50, parsedTimes))
      : 1;

    const id = `vid_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    await saveMediaFile(id, buffer, 'video/mp4');

    const current = await readVideosConfig();
    const newItem = {
      id,
      title,
      filename: cleanFilename,
      mimeType: 'video/mp4',
      sizeBytes: buffer.length,
      timesPerCycle,
      active: true,
      createdAt: new Date().toISOString(),
    };
    const saved = await writeVideosConfig([...(current.items || []), newItem]);

    res.status(201).json({
      ok: true,
      video: {
        ...newItem,
        url: `/api/media/${encodeURIComponent(id)}`,
      },
      updatedAt: saved.updatedAt,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.patch('/api/videos/:id', requireAdminAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const current = await readVideosConfig();
    const items = [...(current.items || [])];
    const idx = items.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ ok: false, error: 'Vídeo não encontrado.' });
      return;
    }

    const updated = { ...items[idx] };
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      updated.title = req.body.title.trim().slice(0, 100);
    }
    if (req.body?.timesPerCycle !== undefined) {
      const parsed = Number.parseInt(String(req.body.timesPerCycle), 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 50) {
        res.status(400).json({
          ok: false,
          error: 'O número de vezes por ciclo deve estar entre 1 e 50.',
        });
        return;
      }
      updated.timesPerCycle = parsed;
    }
    if (typeof req.body?.active === 'boolean') {
      updated.active = req.body.active;
    }

    items[idx] = updated;
    const saved = await writeVideosConfig(items);

    res.json({
      ok: true,
      video: {
        ...updated,
        url: `/api/media/${encodeURIComponent(updated.id)}`,
      },
      updatedAt: saved.updatedAt,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete('/api/videos/:id', requireAdminAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const current = await readVideosConfig();
    const items = current.items || [];
    const exists = items.some((v) => v.id === id);
    if (!exists) {
      res.status(404).json({ ok: false, error: 'Vídeo não encontrado.' });
      return;
    }

    const remaining = items.filter((v) => v.id !== id);
    const saved = await writeVideosConfig(remaining);
    await deleteMediaFile(id);

    res.json({ ok: true, id, updatedAt: saved.updatedAt });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.use((err, _req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    res.status(413).json({
      ok: false,
      error: 'O vídeo excede o limite de 40 MB. Comprima o MP4 antes de carregar.',
    });
    return;
  }
  next(err);
});

// Protect dashboard assets when ADMIN_PASSWORD is configured
app.use(['/dashboard', '/dashboard.html', '/dashboard.css', '/dashboard.js'], requireAdminAuth);

app.get('/dashboard', (_req, res) => {
  res.sendFile(path.join(config.publicDir, 'dashboard.html'));
});

app.get(['/fullscreen', '/gallery'], (_req, res) => {
  res.sendFile(path.join(config.publicDir, 'fullscreen.html'));
});

app.get('/', (req, res, next) => {
  const layout = String(req.query.layout || '').toLowerCase();
  if (layout === 'fullscreen' || layout === 'gallery') {
    res.sendFile(path.join(config.publicDir, 'fullscreen.html'));
    return;
  }
  next();
});

app.use(
  '/assets',
  express.static(path.join(config.publicDir, 'assets'), {
    maxAge: '7d',
  })
);

app.use(express.static(config.publicDir));

async function ensureInitialData() {
  try {
    const [existing] = await Promise.all([
      readPropertiesData(),
      readDisplaySettings(),
      readSyncHistory(),
      readVideosConfig(),
    ]);
    if (!existing || !Array.isArray(existing.properties) || existing.properties.length === 0) {
      console.log('[server] Sem dados iniciais. A executar primeira sincronização...');
      const res = await triggerSync();
      console.log(`[server] Sincronização inicial concluída (${res.count} imóveis).`);
    } else {
      console.log(`[server] Cache carregada (${existing.properties.length} imóveis).`);
    }
  } catch (err) {
    console.error('[server] Falha na sincronização inicial:', err.message);
  }
}

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[server] Digital Signage Habiestilo a correr na porta ${config.port} (storage: ${
      isDatabaseEnabled() ? 'postgres' : 'json'
    }, auth: ${config.auth.password ? 'ativa' : 'desativada'})`
  );
  ensureInitialData();

  if (config.sync.autoSyncMinutes > 0) {
    const intervalMs = config.sync.autoSyncMinutes * 60 * 1000;
    console.log(`[server] Auto-sync agendado a cada ${config.sync.autoSyncMinutes} min.`);
    setInterval(() => {
      triggerSync().catch((err) => {
        console.error('[server] Erro no auto-sync:', err.message);
      });
    }, intervalMs);
  }
});

async function shutdown() {
  server.close(async () => {
    await closeStorage();
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
