const http = require('http');
const { Server } = require('socket.io');
const env = require('./config/env');
const { createApp } = require('./app');
const { setupSockets } = require('./sockets');
const engine = require('./services/quizEngine');
const seed = require('./database/seed');

const server = http.createServer();
const io = new Server(server, {
  cors: { origin: false }, // meme origine uniquement (app locale)
  maxHttpBufferSize: 1e6,
});

const app = createApp(io);
app.set('io', io);
setupSockets(io);

function start() {
  // Premier demarrage : seed admins + banque initiale (idempotent).
  seed.seedAdmins();
  seed.seedQuestions();

  // Sessions interrompues par un arret precedent -> cloturees.
  engine.recoverOnBoot();

  server.on('request', app);
  server.listen(env.PORT, '0.0.0.0', () => {
    console.log(`INDABAX QUIZ demarre sur ${env.PUBLIC_BASE_URL}`);
    console.log(`Reseau local : http://${getLanIp()}:${env.PORT}`);
    console.log(`Admin technique : /technical-admin  (compte: ${env.ADMIN_TECHNICAL_USER})`);
    console.log(`Moderateur      : /moderator       (compte cree au 1er acces)`);
  });
  return server;
}

if (require.main === module) start();

function getLanIp() {
  const os = require('os');
  for (const list of Object.values(os.networkInterfaces())) {
    for (const nic of list || []) {
      if (nic.family === 'IPv4' && !nic.internal) return nic.address;
    }
  }
  return 'localhost';
}

module.exports = { server, io, app, start };
