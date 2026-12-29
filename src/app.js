const path = require('path');
const express = require('express');
const env = require('./config/env');

function createApp(io) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // API
  app.use('/api', require('./routes/public'));
  app.use('/api/admin', require('./routes/admin'));

  // Pages (avant static pour eviter les redirections 301 de repertoire)
  const pub = path.join(env.DATA_DIR, 'public');
  const pages = {
    '/': 'index.html',
    '/join': 'participant/index.html',
    '/moderator': 'moderator/index.html',
    '/technical-admin': 'technical-admin/index.html',
    '/screen': 'screen/index.html',
  };
  for (const [route, file] of Object.entries(pages)) {
    app.get(route, (req, res) => res.sendFile(path.join(pub, file)));
  }

  app.use(express.static(pub));

  // QR de la session pour la page d'accueil (option ?code=)
  app.get('/api/qr.svg', async (req, res) => {
    const QRCode = require('qrcode');
    const url = `${env.PUBLIC_BASE_URL}/join${req.query.code ? `?code=${encodeURIComponent(req.query.code)}` : ''}`;
    try {
      res.type('svg').send(await QRCode.toString(url, { type: 'svg', margin: 1, width: 320 }));
    } catch { res.status(500).end(); }
  });

  app.use((err, req, res, next) => {
    console.error('[http]', err);
    res.status(500).json({ error: 'Erreur interne' });
  });
  return app;
}

module.exports = { createApp };
