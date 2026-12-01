
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const lib = require("tiktok-live-connector");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public", {
  etag: false,
  maxAge: 0,
  setHeaders(res) {
    res.setHeader("Cache-Control", "no-store");
  }
}));

const username =
  process.env.TIKTOK_USERNAME || "bosbakanligi";

const questions = [
  "Aşk mı, tutku mu?",
  "İlk görüşte aşka inanıyor musun?",
  "İlk adımı kim atmalı?",
  "Eski sevgilin yazsa cevap verir misin?",
  "Romantik mi, eğlenceli mi?",
  "Kıskanç biri misin?",
  "Bir insanda ilk neye dikkat edersin?",
  "Güven mi, heyecan mı?",
  "Uzak mesafe ilişkisi yürür mü?",
  "Sence gerçek aşk var mı?",
  "İdeal ilk buluşman nasıl olur?",
  "Aşk için şehir değiştirir misin?"
];

const users = new Map();

let online = false;
let connecting = false;
let connection;
let retryTimer;

let questionIndex = 0;
let questionEnd = Date.now() + 30000;
let matchEnd = Date.now() + 60000;

let totalLikes = 0;
let totalGifts = 0;
let currentMatch = null;
let lastGift = null;

function normalize(t) {
  return String(t || "")
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .trim();
}

function clean(t, max = 100) {
  return String(t || "")
    .replace(/[\u0000-\u001f]/g, "")
    .slice(0, max);
}

function person(d) {
  const u = d.user || {};

  const id = String(
    d.userId ||
    u.userId ||
    u.id ||
    d.uniqueId ||
    u.uniqueId ||
    ""
  );

  if (!id) return null;

  if (!users.has(id)) {
    users.set(id, {
      id,
      name: clean(
        d.nickname ||
        u.nickname ||
        d.uniqueId ||
        u.uniqueId ||
        "Misafir", 35
      ),
      joined: false,
      diamonds: 0,
      gifts: 0,
      followed: false,
      lastChat: 0,
      lastActive: Date.now()
    });
  }

  const p = users.get(id);
  p.lastActive = Date.now();

  return p;
}

function voice(text, priority = 1) {
  io.emit("voice", {
    text: clean(text, 220),
    priority
  });
}

function notice(text) {
  io.emit("notice", clean(text, 150));
}

function eligible() {
  return [...users.values()].filter(p =>
    p.joined &&
    Date.now() - p.lastActive < 600000
  );
}

function state() {

  const supporters = [...users.values()]
    .filter(p => p.diamonds > 0)
    .sort((a,b) => b.diamonds-a.diamonds)
    .slice(0,3)
    .map(p => ({
      name: p.name,
      diamonds: p.diamonds,
      gifts: p.gifts
    }));

  return {
    online,
    question: questions[questionIndex],
    questionEnd,
    matchEnd,
    now: Date.now(),
    participants: eligible().length,
    totalLikes,
    totalGifts,
    currentMatch,
    lastGift,
    supporters
  };
}

function broadcast() {
  io.emit("state", state());
}

function nextQuestion() {

  questionIndex =
    (questionIndex + 1) % questions.length;

  questionEnd = Date.now() + 30000;

  if (online) {
    voice(
      "Gecenin yeni sorusu... " +
      questions[questionIndex], 1
    );
  }

  broadcast();
}

function matchPeople() {

  matchEnd = Date.now() + 60000;

  const pool = eligible();

  if (pool.length < 2) {
    currentMatch = null;
    broadcast();
    return;
  }

  const a = pool.splice(
    Math.floor(Math.random()*pool.length),1
  )[0];

  const b = pool[
    Math.floor(Math.random()*pool.length)
  ];

  currentMatch = {
    ids: [a.id,b.id],
    first: a.name,
    second: b.name,
    score: Math.floor(Math.random()*41)+60,
    time: Date.now()
  };

  a.joined = false;
  b.joined = false;

  io.emit("match", currentMatch);

  voice(
    "Gecenin yeni eşleşmesi... " +
    a.name + " ve " + b.name +
    ". Keyifli sohbetler dilerim.", 2
  );

  broadcast();
}

setInterval(() => {

  if (Date.now() >= questionEnd)
    nextQuestion();

  if (Date.now() >= matchEnd)
    matchPeople();

},1000);

setInterval(broadcast,3000);

setInterval(() => {

  if (!online) return;

  voice(
    "Geceye hoş geldiniz... " +
    "On sekiz yaş ve üzerindeyseniz, " +
    "eşleşmeye ücretsiz katılabilirsiniz.", 1
  );

},120000);

function giftInfo(d) {

  const name = clean(
    d.giftName ||
    d.giftDetails?.giftName ||
    d.gift?.name ||
    "Hediye", 50
  );

  const g = normalize(name);

  if (/universe|evren/.test(g))
    return {
      name, icon:"🪐", effect:"universe",
      speech:"Bu gece unutulmaz bir an yaşıyoruz."
    };

  if (/lion|aslan/.test(g))
    return {
      name, icon:"🦁", effect:"royal",
      speech:"Gecenin yıldızı aramızda."
    };

  if (/sports car|sport car|spor araba/.test(g))
    return {
      name, icon:"🏎️", effect:"vip",
      speech:"Muhteşem bir VIP gösterisi."
    };

  if (/rocket|roket/.test(g))
    return {
      name, icon:"🚀", effect:"rocket",
      speech:"Bu gece yıldızlara ulaşıyoruz."
    };

  if (/galaxy|galaksi/.test(g))
    return {
      name, icon:"🌌", effect:"galaxy",
      speech:"Bu gece yıldızlar senin için parlıyor."
    };

  if (/diamond|elmas/.test(g))
    return {
      name, icon:"💎", effect:"diamond",
      speech:"Işıltılı bir destek."
    };

  if (/bouquet|buket/.test(g))
    return {
      name, icon:"💐", effect:"rose",
      speech:"Ne güzel bir sürpriz."
    };

  if (/bear|ayicik/.test(g))
    return {
      name, icon:"🧸", effect:"heart",
      speech:"Çok güzel bir hediye."
    };

  if (/rose|gul/.test(g))
    return {
      name, icon:"🌹", effect:"rose",
      speech:"Bu güzel gül için teşekkür ederim."
    };

  if (/heart|kalp/.test(g))
    return {
      name, icon:"❤️", effect:"heart",
      speech:"Güzel desteğin için teşekkür ederim."
    };

  return {
    name, icon:"🎁", effect:"heart",
    speech:"Güzel hediyen için teşekkür ederim."
  };
}

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect,15000);
}

async function connect() {

  if (online || connecting) return;

  connecting = true;

  try {

    const C =
      lib.TikTokLiveConnection ||
      lib.WebcastPushConnection;

    const c = new C(username,{
      processInitialData:false
    });

    connection = c;

    c.on("chat",d => {

      if (connection !== c) return;

      const p = person(d);
      if (!p) return;

      const t = normalize(
        d.comment || d.content || ""
      );

      if (["ayril","iptal","cik"].includes(t)) {

        p.joined = false;

        if (currentMatch?.ids.includes(p.id))
          currentMatch = null;

        broadcast();
        return;
      }

      if (t === "18+ katil") {

        if (p.joined) return;

        p.joined = true;

        notice(
          p.name + " eşleşme listesine katıldı."
        );

        broadcast();
        return;
      }

      if (t === "katil" || t === "esles") {

        notice(
          "18 yaş ve üzerindeysen 18+ KATIL yaz."
        );

        return;
      }

      // Serbest yorumları otomatik yayınlama.
      // Yalnızca önceden belirlenmiş güvenli
      // cevapları ekrana yansıt.

      const allowed = [
        "ask","tutku","evet","hayir",
        "guven","heyecan","romantik",
        "eglenceli","bilmiyorum",
        "ikisi de","❤️","💗"
      ];

      if (!allowed.includes(t)) return;

      if (Date.now()-p.lastChat < 3000)
        return;

      p.lastChat = Date.now();

      io.emit("chat",{
        name:p.name,
        text:clean(d.comment || d.content,40)
      });

    });

    c.on("like",d => {

      if (connection !== c) return;

      const n = Number(
        d.likeCount ??
        d.count ??
        d.like?.count ??
        d.data?.likeCount
      );

      if (!Number.isFinite(n) || n <= 0)
        return;

      totalLikes += n;

      io.emit("hearts",{
        count:Math.min(n,25)
      });

    });

    c.on("follow",d => {

      if (connection !== c) return;

      const p = person(d);

      if (!p || p.followed) return;

      p.followed = true;

      notice(p.name+" aramıza katıldı!");

      voice(
        p.name +
        ", takibin için teşekkür ederim. " +
        "Geceye hoş geldin.", 2
      );

    });

    c.on("gift",d => {

      if (connection !== c) return;

      if (
        Number(
          d.giftType ??
          d.giftDetails?.giftType ??
          d.gift?.type
        ) === 1 && !d.repeatEnd
      ) return;

      const p = person(d);
      if (!p) return;

      const g = giftInfo(d);

      const count = Math.max(
        1,Number(d.repeatCount)||1
      );

      const unit = Math.max(
        0,
        Number(
          d.diamondCount ??
          d.giftDetails?.diamondCount ??
          d.gift?.diamondCount
        ) || 0
      );

      const diamonds = unit*count;

      p.gifts += count;
      p.diamonds += diamonds;

      totalGifts += count;

      const big =
        diamonds >= 1000 ||
        ["universe","royal","vip",
         "rocket","galaxy"].includes(g.effect);

      lastGift = {
        name:p.name,
        gift:g.name,
        icon:g.icon,
        effect:g.effect,
        count,
        diamonds,
        big
      };

      io.emit("gift",lastGift);

      voice(
        p.name + "... " +
        g.speech +
        (big
          ? " Bu muhteşem hediyen için çok teşekkür ederim."
          : ""),
        big ? 3 : 2
      );

      console.log("GIFT",lastGift);

      broadcast();

    });

    c.on("disconnected",() => {

      if (connection !== c) return;

      online = false;
      broadcast();
      retry();

    });

    c.on("error",e => {
      console.log(String(e));
    });

    await c.connect();

    online = true;
    broadcast();

    console.log("TikTok aktif:",username);

  } catch(e) {

    online = false;
    console.log(String(e));
    retry();

  } finally {

    connecting = false;

  }
}

io.on("connection",socket => {
  socket.emit("state",state());
});

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  connect
);
