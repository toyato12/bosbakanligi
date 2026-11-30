const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { TikTokLiveConnection } = require("tiktok-live-connector");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const username = "bosbakanligi";

app.use(express.static("public"));

let connection;
let connecting = false;
let connected = false;
let retryTimer;

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connectTikTok, 15000);
}

async function connectTikTok() {
  if (connecting || connected) return;
  connecting = true;

  try {
    connection = new TikTokLiveConnection(username);

    connection.on("gift", data => {
      if (data.giftType === 1 && !data.repeatEnd) return;

      io.emit("gift", {
        username: data.uniqueId || data.user?.uniqueId || "Misafir",
        nickname: data.nickname || data.user?.nickname || "",
        giftName: data.giftName,
        count: data.repeatCount || 1,
        diamonds: data.diamondCount || 0
      });
    });

    connection.on("disconnected", () => {
      connected = false;
      io.emit("status", "offline");
      retry();
    });

    connection.on("error", err => {
      console.log("TikTok:", String(err));
    });

    await connection.connect();
    connected = true;

    console.log("TikTok baglandi");
    io.emit("status", "connected");

  } catch (err) {
    connected = false;
    console.log("Baglanti hatasi:", String(err));
    io.emit("status", "offline");
    retry();
  } finally {
    connecting = false;
  }
}

io.on("connection", socket => {
  socket.emit("status", connected ? "connected" : "offline");
});

app.get("/health", (req, res) => {
  res.json({ running: true, connected });
});

server.listen(process.env.PORT || 10000, "0.0.0.0", () => {
  console.log("Bos Bakanligi hazir");
  connectTikTok();
});
