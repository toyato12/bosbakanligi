
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const lib = require("tiktok-live-connector");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const username = process.env.TIKTOK_USERNAME || "bosbakanligi";

const signs = "koç boğa ikizler yengeç aslan başak terazi akrep yay oğlak kova balık".split(" ");

const users = new Map();

let online = false;
let connecting = false;
let timer;
let room;

function person(d) {
  const u = d.user || {};

  const id = String(
    d.userId ||
    u.userId ||
    d.uniqueId ||
    u.uniqueId ||
    ""
  );

  if (!id) return null;

  if (!users.has(id)) {
    users.set(id, {
      id,
      name: String(
        d.nickname ||
        u.nickname ||
        d.uniqueId ||
        u.uniqueId ||
        "Misafir"
      ).slice(0, 60),
      likes: 0,
      sign: "",
      follow: false,
      share: false,
      comment: false,
      last: 0
    });
  }

  return users.get(id);
}

function reward(p, type, reason) {
  io.emit("reading", {
    name: p.name,
    sign: p.sign,
    type,
    reason
  });
}

function notice(p, message) {
  io.emit("notice", {
    name: p.name,
    message
  });
}

function retry() {
  clearTimeout(timer);
  timer = setTimeout(connect, 15000);
}

async function connect() {

  if (online || connecting) return;

  connecting = true;

  try {

    const C =
      lib.TikTokLiveConnection ||
      lib.WebcastPushConnection;

    const c = new C(username, {
      processInitialData: false
    });

    // YAYINA KATILANLAR

    c.on("member", d => {

      const p = person(d);

      if (p && Date.now() - p.last > 120000) {

        p.last = Date.now();

        notice(p, "aramıza hoş geldin!");

      }

    });

    // KISIYE OZEL BEGENILER

    c.on("like", d => {

      const p = person(d);
      const n = Number(d.likeCount);

      if (!p || !Number.isFinite(n) || n <= 0)
        return;

      const old = p.likes;

      p.likes += n;

      io.emit("likes", {
        name: p.name,
        count: p.likes
      });

      for (const [goal, type] of [
        [100, "daily"],
        [500, "love"],
        [1000, "detail"]
      ]) {

        if (old < goal && p.likes >= goal) {

          reward(
            p,
            type,
            goal + " beğeni ödülü"
          );

        }

      }

    });

    // TAKIP ODULU

    c.on("follow", d => {

      const p = person(d);

      if (p && !p.follow) {

        p.follow = true;

        notice(
          p,
          "takibin için teşekkürler!"
        );

        reward(
          p,
          "luck",
          "Takip hediyesi"
        );

      }

    });

    // PAYLASIM ODULU

    c.on("share", d => {

      const p = person(d);

      if (p && !p.share) {

        p.share = true;

        reward(
          p,
          "luck",
          "Paylaşım ödülü"
        );

      }

    });

    // BURC ALGILAMA

    c.on("chat", d => {

      const p = person(d);

      if (!p) return;

      const words = String(d.comment || "")
        .toLocaleLowerCase("tr")
        .split(/[^\p{L}]+/u);

      const sign = signs.find(
        s => words.includes(s)
      );

      if (sign) {

        p.sign = sign;

        if (!p.comment) {

          p.comment = true;

          reward(
            p,
            "daily",
            "Burç yorumu"
          );

        }

      }

    });

    // HEDIYE SISTEMI

    c.on("gift", d => {

      if (
        Number(
          d.giftType ??
          d.giftDetails?.giftType
        ) === 1 &&
        !d.repeatEnd
      ) return;

      const p = person(d);

      if (!p) return;

      const gift = String(
        d.giftName ||
        d.giftDetails?.giftName ||
        "Hediye"
      );

      const value = Number(
        d.diamondCount ||
        d.giftDetails?.diamondCount ||
        0
      ) * Number(d.repeatCount || 1);

      reward(
        p,
        value >= 20
          ? "detail"
          : /heart|kalp/i.test(gift)
          ? "love"
          : "daily",
        gift
      );

    });

    c.on("disconnected", () => {

      online = false;

      io.emit("status", false);

      retry();

    });

    c.on("error", e => {
      console.log(String(e));
    });

    const state = await c.connect();

    const next = state?.roomId;

    if (next && room && next !== room) {
      users.clear();
    }

    if (next) room = next;

    online = true;

    io.emit("status", true);

  } catch (e) {

    console.log(String(e));

    online = false;

    retry();

  } finally {

    connecting = false;

  }

}

io.on("connection", s => {
  s.emit("status", online);
});

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  connect
);
