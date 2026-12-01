const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const TikTok = require("tiktok-live-connector");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const username = (
  process.env.TIKTOK_USERNAME || "bosbakanligi"
).replace(/^@/, "");

const supporters = new Map();
let connected = false;
let retry;
let connecting = false;
let lastSpeech = 0;
let client;

const signs = {
  "koç": "Bugün cesaretin ön plana çıkıyor.",
  "boğa": "Kendine zaman ayırman gereken bir gün.",
  "ikizler": "Yeni sohbetler sana ilham verebilir.",
  "yengeç": "Bugün duygularına kulak ver.",
  "aslan": "Kendine güven ve enerjini koru.",
  "başak": "Küçük detaylar bugün önemli olabilir.",
  "terazi": "Hayatında dengeye yer aç.",
  "akrep": "Duygularını ifade etmekten çekinme.",
  "yay": "Yeni fikirlere açık ol.",
  "oğlak": "Sabırlı olmak sana iyi gelebilir.",
  "kova": "Yaratıcılığını ortaya çıkar.",
  "balık": "Hayallerine biraz zaman ayır."
};

function top() {
  return [...supporters.values()]
    .sort((a,b) => b.points - a.points)
    .slice(0,5);
}

function speak(text) {
  io.emit("speech", String(text).slice(0,250));
}

function nameOf(d) {
  return String(
    d.nickname ||
    d.user?.nickname ||
    d.uniqueId ||
    d.user?.uniqueId ||
    "Misafir"
  ).slice(0,35);
}

function status(value) {
  connected = value;
  io.emit("status", value);
}

function reconnect() {
  clearTimeout(retry);
  retry = setTimeout(connect, 20000);
}

async function connect() {
  if (connecting || connected) return;
  connecting = true;

  try {
    const Connector =
      TikTok.TikTokLiveConnection ||
      TikTok.WebcastPushConnection;

    client = new Connector(username);

    client.on("chat", d => {
      const comment = String(d.comment || "")
        .trim()
        .toLocaleLowerCase("tr-TR");

      const sign = Object.keys(signs).find(
        s => comment === s
      );

      if (sign && Date.now() - lastSpeech > 8000) {
        lastSpeech = Date.now();

        speak(
          `${nameOf(d)}, hoş geldin. ` +
          `${sign} burcu için mesajım şu. ` +
          signs[sign]
        );
      }
    });

    client.on("gift", d => {
      const type =
        d.giftType ?? d.giftDetails?.giftType;

      if (type === 1 && !d.repeatEnd) return;

      const name = nameOf(d);

      const id = String(
        d.userId ||
        d.user?.userId ||
        d.uniqueId ||
        name
      );

      const points =
        Number(
          d.diamondCount ||
          d.giftDetails?.diamondCount ||
          0
        ) * Number(d.repeatCount || 1);

      supporters.set(id, {
        name,
        points:
          (supporters.get(id)?.points || 0) +
          Math.max(0, points || 0)
      });

      io.emit("gift", {
        name,
        points,
        gift:
          d.giftName ||
          d.giftDetails?.giftName ||
          "Hediye",
        top: top()
      });

      speak(
        `${name}, güzel hediyen için ` +
        `çok teşekkür ederim.`
      );
    });

    client.on("follow", d => {
      speak(
        `${nameOf(d)}, ailemize hoş geldin. ` +
        `Takibin için teşekkür ederim.`
      );
    });

    client.on("disconnected", () => {
      status(false);
      reconnect();
    });

    await client.connect();
    status(true);

  } catch (e) {
    console.log("TikTok:", e.message);
    status(false);
    reconnect();

  } finally {
    connecting = false;
  }
}

io.on("connection", socket => {
  socket.emit("status", connected);
  socket.emit("ranking", top());
});

setInterval(() => {
  if (connected) {
    speak(
      "Hoş geldiniz. Burcunuzu yorumlara " +
      "yazarak günlük mesajınızı öğrenebilirsiniz."
    );
  }
}, 90000);

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  connect
);
