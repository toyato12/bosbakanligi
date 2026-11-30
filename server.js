
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const {
  TikTokLiveConnection
} = require("tiktok-live-connector");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const username = "bosbakanligi";

app.use(express.static("public"));

let connection;
let connecting = false;
let connected = false;
let retryTimer;

const userSigns = new Map();

const signs = [
  "koç", "boğa", "ikizler", "yengeç",
  "aslan", "başak", "terazi", "akrep",
  "yay", "oğlak", "kova", "balık"
];

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connectTikTok, 15000);
}

async function connectTikTok() {
  if (connecting || connected) return;

  connecting = true;

  try {
    connection = new TikTokLiveConnection(username, {
      processInitialData: false
    });

    connection.on("chat", data => {
      const user = data.uniqueId ||
        data.user?.uniqueId || "Misafir";

      const comment = String(data.comment || "")
        .toLocaleLowerCase("tr-TR");

      const sign = signs.find(s =>
        comment.split(/\s+/).includes(s)
      );

      if (sign) {
        userSigns.set(user, sign);

        io.emit("burc", {
          user,
          sign
        });
      }
    });

    connection.on("gift", data => {
      if (data.giftType === 1 &&
          !data.repeatEnd) return;

      const user = data.uniqueId ||
        data.user?.uniqueId || "Misafir";

      const nickname = data.nickname ||
        data.user?.nickname || user;

      const giftName = data.giftName || "Hediye";
      const count = data.repeatCount || 1;
      const diamonds = (data.diamondCount || 0) * count;

      let type = "gunluk";

      if (/heart|kalp/i.test(giftName)) {
        type = "ask";
      }

      if (diamonds >= 20) {
        type = "detayli";
      }

      io.emit("fal", {
        user,
        nickname,
        giftName,
        count,
        diamonds,
        type,
        sign: userSigns.get(user) || ""
      });
    });

    connection.on("disconnected", () => {
      connected = false;
      io.emit("status", "offline");
      retry();
    });

    connection.on("error", error => {
      console.log("TikTok:", String(error));
    });

    await connection.connect();

    connected = true;

    console.log("TikTok baglandi");
    io.emit("status", "connected");

  } catch (error) {
    connected = false;

    console.log("Baglanti hatasi:", String(error));

    io.emit("status", "offline");
    retry();

  } finally {
    connecting = false;
  }
}

io.on("connection", socket => {
  socket.emit(
    "status",
    connected ? "connected" : "offline"
  );
});

app.get("/health", (req, res) => {
  res.json({
    running: true,
    connected
  });
});

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  () => {
    console.log("Kader Odasi hazir");
    connectTikTok();
  }
);
