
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
  "Şu anda hayatında biri var mı?",
  "Eski sevgilin yazsa cevap verir misin?",
  "İlk adımı kim atmalı?",
  "Kıskanç biri misin?",
  "Bir insanda ilk neye dikkat edersin?",
  "Uzak mesafe ilişkisi yürür mü?",
  "Aşk için şehir değiştirir misin?",
  "Romantik mi, eğlenceli mi?",
  "Seni en çok hangi davranış etkiler?",
  "Güven mi, heyecan mı?",
  "Gece sohbeti mi, gündüz buluşması mı?",
  "Sence gerçek aşk var mı?",
  "İdeal ilk buluşman nasıl olur?"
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

function normalize(text) {
  return String(text)
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"")
    .replace(/ı/g,"i")
    .trim();
}

function clean(text,max=100) {
  return String(text || "")
    .replace(/[\u0000-\u001f]/g,"")
    .slice(0,max);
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

    users.set(id,{
      id,
      name:clean(
        d.nickname ||
        u.nickname ||
        d.uniqueId ||
        u.uniqueId ||
        "Misafir",35
      ),
      joined:false,
      likes:0,
      gifts:0,
      followed:false,
      lastChat:0,
      lastActive:Date.now()
    });

  }

  const p = users.get(id);

  p.lastActive = Date.now();

  return p;
}

function voice(text,priority=1) {

  io.emit("voice",{
    text:clean(text,220),
    priority
  });

}

function notice(text) {
  io.emit("notice",clean(text,150));
}

function eligible() {

  return [...users.values()].filter(p =>
    p.joined &&
    Date.now()-p.lastActive < 600000
  );

}

function state() {

  return {
    online,
    question:questions[questionIndex],
    questionEnd,
    matchEnd,
    now:Date.now(),
    participants:eligible().length,
    totalLikes,
    totalGifts,
    currentMatch,
    lastGift
  };

}

function broadcast() {
  io.emit("state",state());
}

function nextQuestion() {

  questionIndex =
    (questionIndex+1)%questions.length;

  questionEnd = Date.now()+30000;

  io.emit("question",{
    text:questions[questionIndex]
  });

  if (online) {

    voice(
      "Gecenin yeni sorusu... "+
      questions[questionIndex],
      1
    );

  }

  broadcast();
}

function matchPeople() {

  matchEnd = Date.now()+60000;

  const pool = eligible();

  if (pool.length < 2) {

    currentMatch = null;

    notice(
      "Eşleşme için en az iki gönüllü yetişkin bekleniyor."
    );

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
    first:a.name,
    second:b.name,
    score:Math.floor(Math.random()*41)+60,
    time:Date.now()
  };

  // Her yeni eşleşme için yeniden onay gerekir.

  a.joined = false;
  b.joined = false;

  io.emit("match",currentMatch);

  voice(
    "Ve gecenin yeni eşleşmesi geliyor... "+
    a.name+" ve "+b.name+
    ". Bakalım sohbetleri nasıl ilerleyecek?",
    2
  );

  broadcast();
}

setInterval(()=>{

  const now = Date.now();

  if (now >= questionEnd)
    nextQuestion();

  if (now >= matchEnd)
    matchPeople();

},1000);

setInterval(broadcast,3000);

setInterval(()=>{

  if (!online) return;

  voice(
    "Geceye hoş geldiniz... "+
    "On sekiz yaşından büyükseniz, "+
    "eşleşmeye katılmak için yorumlara katıl yazabilirsiniz.",
    1
  );

},120000);

function giftInfo(d) {

  const name = clean(
    d.giftName ||
    d.giftDetails?.giftName ||
    "Hediye",40
  );

  const g = normalize(name);

  if (/lion|aslan/.test(g))
    return {name,icon:"👑",effect:"royal"};

  if (/galaxy|galaksi/.test(g))
    return {name,icon:"🌌",effect:"galaxy"};

  if (/rose|gul/.test(g))
    return {name,icon:"🌹",effect:"rose"};

  if (/heart|kalp/.test(g))
    return {name,icon:"❤️",effect:"heart"};

  return {name,icon:"💝",effect:"heart"};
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

    c.on("chat",d=>{

      if (connection !== c) return;

      const p = person(d);

      if (!p) return;

      const text = clean(
        d.comment || d.content || "",120
      );

      const t = normalize(text);

      if (t === "ayril" ||
          t === "iptal" ||
          t === "cik") {

        p.joined = false;

        notice(p.name+" eşleşmeden ayrıldı.");

        broadcast();

        return;
      }

      if (t === "katil" ||
          t === "esles") {

        notice(
          p.name+
          ", yetişkinsen ve eşleşmeyi kabul ediyorsan 18+ KATIL yaz."
        );

        return;
      }

      if (t === "18+ katil") {

        if (p.joined) return;

        p.joined = true;

        notice(
          p.name+
          " eşleşme listesine katıldı."
        );

        voice(
          p.name+
          ", geceye hoş geldin.",
          1
        );

        broadcast();

        return;
      }

      // Yorumların ekrana yansımasını sınırla.

      if (Date.now()-p.lastChat < 3000)
        return;

      p.lastChat = Date.now();

      // Telefon numarası ve bağlantıları gösterme.

      if (
        /\d{7,}/.test(text) ||
        /(?:\d[\s()+-]*){7,}/.test(text) ||
        /https?:|www\.|@\w+/i.test(text)
      ) return;

      // Temel uygunsuz içerik filtresi.

      if (
        /\b(seks|porno|sikis|amk|orospu|siktir|yarrak|amcik)\b/i.test(t)
      ) return;

      // Yalnızca eşleşmeye onay verenlerin
      // yorumları yayın ekranında gösterilir.

      if (!p.joined) return;

      io.emit("chat",{
        name:p.name,
        text
      });

    });

    c.on("like",d=>{

      if (connection !== c) return;

      const p = person(d);

      const n = Number(
        d.likeCount ??
        d.count ??
        d.like?.count ??
        d.data?.likeCount
      );

      if (!p ||
          !Number.isFinite(n) ||
          n<=0) {

        console.log("LIKE_FORMAT",{
          likeCount:d.likeCount,
          count:d.count,
          totalLikeCount:d.totalLikeCount
        });

        return;
      }

      p.likes += n;

      totalLikes += n;

      io.emit("hearts",{
        count:Math.min(n,25)
      });

    });

    c.on("follow",d=>{

      if (connection !== c) return;

      const p = person(d);

      if (!p || p.followed) return;

      p.followed = true;

      notice(
        p.name+" ailemize katıldı!"
      );

      voice(
        p.name+
        ", takibin için teşekkür ederim. "+
        "Aramıza hoş geldin.",
        2
      );

    });

    c.on("gift",d=>{

      if (connection !== c) return;

      if (
        Number(
          d.giftType ??
          d.giftDetails?.giftType
        ) === 1 && !d.repeatEnd
      ) return;

      const p = person(d);

      if (!p) return;

      const g = giftInfo(d);

      const count = Math.max(
        1,Number(d.repeatCount)||1
      );

      p.gifts += count;

      totalGifts += count;

      lastGift = {
        name:p.name,
        gift:g.name,
        icon:g.icon,
        effect:g.effect,
        count
      };

      io.emit("gift",lastGift);

      voice(
        p.name+
        "... Güzel hediyen için çok teşekkür ederim.",
        3
      );

      broadcast();

    });

    c.on("disconnected",()=>{

      if (connection !== c) return;

      online = false;

      broadcast();

      retry();

    });

    c.on("error",e=>{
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

io.on("connection",socket=>{

  socket.emit("state",state());

});

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  connect
);
