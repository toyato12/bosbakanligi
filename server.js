const express = require('express');
const http = require('http');
const app = express();
const server = http.createServer(app);
const io = new (require('socket.io').Server)(server);

app.use(express.static('public'));

const scores = new Map();

const signs = [
  'koç', 'boğa', 'ikizler', 'yengeç',
  'aslan', 'başak', 'terazi', 'akrep',
  'yay', 'oğlak', 'kova', 'balık'
];

const messages = [
  'Bugün kendine zaman ayır. Yeni fikirlere açık ol.',
  'Bugün küçük bir değişiklik sana iyi gelebilir.',
  'Duygularını ifade etmek için güzel bir gün.'
];

let connected = false;
let last = 0;

const clean = x => String(x || 'Misafir').slice(0, 40);

io.on('connection', s => {
  s.emit('status', connected);
});

function send(text) {
  io.emit('speech', text);
}

async function connect() {
  try {
    const lib = require('tiktok-live-connector');
    const C = lib.TikTokLiveConnection || lib.WebcastPushConnection;

    const c = new C(
      (process.env.TIKTOK_USERNAME || 'bosbakanligi')
        .replace(/^@/, '')
    );

    c.on('chat', d => {
      const sign = String(d.comment || '')
        .trim().toLocaleLowerCase('tr');

      if (signs.includes(sign) && Date.now() - last > 12000) {
        last = Date.now();

        const name = clean(
          d.nickname || d.user?.nickname || d.uniqueId
        );

        const message = messages[
          Math.floor(Math.random() * messages.length)
        ];

        send(`${name}, ${sign} burcu. ${message}`);
      }
    });

    c.on('gift', d => {
      if (d.giftType === 1 && !d.repeatEnd) return;

      const name = clean(
        d.nickname || d.user?.nickname || d.uniqueId
      );

      const points = Math.max(
        0,
        Number(d.diamondCount || d.giftDetails?.diamondCount || 0)
        * Number(d.repeatCount || 1)
      );

      const id = String(
        d.userId || d.user?.userId || d.uniqueId || name
      );

      scores.set(id, {
        name,
        points: (scores.get(id)?.points || 0) + points
      });

      io.emit('gift', {
        name,
        gift: clean(
          d.giftName || d.giftDetails?.giftName || 'Hediye'
        ),
        points,
        top: [...scores.values()]
          .sort((a, b) => b.points - a.points)
          .slice(0, 3)
      });

      send(`${name}, güzel hediyen için çok teşekkür ederim.`);
    });

    c.on('disconnected', () => {
      connected = false;
      io.emit('status', false);
      setTimeout(connect, 20000);
    });

    await c.connect();

    connected = true;
    io.emit('status', true);

  } catch (e) {
    console.error(e.message);
    setTimeout(connect, 30000);
  }
}

server.listen(process.env.PORT || 10000, () => connect());
