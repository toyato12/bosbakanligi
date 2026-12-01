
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

const cities = [
  "Adana","Adıyaman","Afyonkarahisar","Ağrı",
  "Amasya","Ankara","Antalya","Artvin",
  "Aydın","Balıkesir","Bilecik","Bingöl",
  "Bitlis","Bolu","Burdur","Bursa",
  "Çanakkale","Çankırı","Çorum","Denizli",
  "Diyarbakır","Edirne","Elazığ","Erzincan",
  "Erzurum","Eskişehir","Gaziantep","Giresun",
  "Gümüşhane","Hakkari","Hatay","Isparta",
  "Mersin","İstanbul","İzmir","Kars",
  "Kastamonu","Kayseri","Kırklareli","Kırşehir",
  "Kocaeli","Konya","Kütahya","Malatya",
  "Manisa","Kahramanmaraş","Mardin","Muğla",
  "Muş","Nevşehir","Niğde","Ordu",
  "Rize","Sakarya","Samsun","Siirt",
  "Sinop","Sivas","Tekirdağ","Tokat",
  "Trabzon","Tunceli","Şanlıurfa","Uşak",
  "Van","Yozgat","Zonguldak","Aksaray",
  "Bayburt","Karaman","Kırıkkale","Batman",
  "Şırnak","Bartın","Ardahan","Iğdır",
  "Yalova","Karabük","Kilis","Osmaniye","Düzce"
];

const ROUND = 15 * 60 * 1000;

const users = new Map();

let scores = Array(81).fill(0);
let dailyScores = Array(81).fill(0);
let day = dayKey();
let round = 1;
let endTime = Date.now() + ROUND;
let winner = null;
let lastGift = null;
let online = false;
let connecting = false;
let retryTimer;
let connection;
let dirty = true;

function dayKey() {
  return new Date().toLocaleDateString(
    "en-CA", {timeZone:"Europe/Istanbul"}
  );
}

function normalize(t) {
  return String(t)
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"")
    .replace(/ı/g,"i")
    .trim();
}

function cityFrom(text) {
  const t = normalize(text);

  if (/^\d{1,2}$/.test(t)) {
    const n = Number(t);
    return n >= 1 && n <= 81 ? n-1 : -1;
  }

  const aliases = {
    afyon:2,
    urfa:62,
    maras:45,
    antep:26,
    icel:32,
    izmit:40
  };

  if (Object.hasOwn(aliases,t))
    return aliases[t];

  return cities.findIndex(
    c => normalize(c) === t
  );
}

function person(d) {
  const u = d.user || {};

  const id = String(
    d.userId || u.userId ||
    u.id || d.uniqueId ||
    u.uniqueId || ""
  );

  if (!id) return null;

  if (!users.has(id)) {
    users.set(id,{
      id,
      name:String(
        d.nickname || u.nickname ||
        d.uniqueId || u.uniqueId ||
        "İzleyici"
      ).slice(0,50),
      city:-1,
      points:0,
      likes:0,
      pending:0,
      followed:false,
      shared:false
    });
  }

  return users.get(id);
}

function addPoints(p,n) {
  n = Math.floor(Number(n));

  if (!Number.isFinite(n) || n <= 0)
    return;

  if (p.city < 0) {
    p.pending += n;
    return;
  }

  scores[p.city] += n;
  dailyScores[p.city] += n;
  p.points += n;
  dirty = true;
}

function announce(p,text,icon="⚡") {
  io.emit("notice",{
    name:p.name,
    city:cities[p.city] || "",
    text,
    icon
  });
}

function voice(text) {
  io.emit("voice",text);
}

function ranking(values) {
  return values.map((score,i)=>({
    city:cities[i],
    id:i,
    score
  })).filter(x=>x.score>0)
    .sort((a,b)=>b.score-a.score);
}

function state() {
  return {
    cities,
    scores,
    ranking:ranking(scores),
    daily:ranking(dailyScores)[0] || null,
    players:[...users.values()]
      .filter(p=>p.city>=0 && p.points>0)
      .sort((a,b)=>b.points-a.points)
      .slice(0,5)
      .map(p=>({
        name:p.name,
        city:cities[p.city],
        points:p.points
      })),
    count:[...users.values()]
      .filter(p=>p.city>=0).length,
    online,
    round,
    endTime,
    now:Date.now(),
    winner,
    lastGift
  };
}

function finishRound() {
  const ranked = ranking(scores);

  winner = ranked[0] || null;

  const tied = winner
    ? ranked.filter(x=>x.score===winner.score)
    : [];

  if (winner) {
    io.emit("champion",{
      ...winner,
      tied:tied.map(x=>x.city)
    });

    voice(
      tied.length>1
      ? "Bu tur beraberlikle tamamlandı."
      : "Tebrikler "+winner.city+
        "! Bu turun şampiyonu oldunuz."
    );
  }

  scores = Array(81).fill(0);

  for (const p of users.values()) {
    p.points = 0;
    p.likes = 0;
    p.pending = 0;
  }

  round++;
  endTime = Date.now()+ROUND;
  dirty = true;
}

setInterval(()=>{
  if (day !== dayKey()) {
    day = dayKey();
    dailyScores = Array(81).fill(0);
    dirty = true;
  }

  if (Date.now() >= endTime)
    finishRound();

  if (dirty) {
    io.emit("state",state());
    dirty = false;
  }
},500);

setInterval(()=>{
  io.emit("state",state());
},5000);

function giftPoints(d) {
  const name = String(
    d.giftName ||
    d.giftDetails?.giftName ||
    "Hediye"
  );

  const g = normalize(name);

  let points = 0;
  let icon = "🎁";

  if (/lion|aslan/.test(g)) {
    points=250000; icon="🦁";
  } else if (/galaxy|galaksi/.test(g)) {
    points=50000; icon="🌌";
  } else if (/donut|doughnut/.test(g)) {
    points=5000; icon="🍩";
  } else if (/tulip|lale/.test(g)) {
    points=1000; icon="🌷";
  } else if (/heart|kalp/.test(g)) {
    points=500; icon="❤️";
  } else if (/rose|gul/.test(g)) {
    points=100; icon="🌹";
  } else {
    points = Math.max(
      100,
      (Number(
        d.diamondCount ??
        d.giftDetails?.diamondCount
      ) || 1)*100
    );
  }

  return {name,points,icon};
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
      if (connection!==c) return;

      const p = person(d);
      if (!p) return;

      const city = cityFrom(
        d.comment || d.content || ""
      );

      if (city<0) return;

      if (p.city===city) return;

      if (p.city>=0 && p.points>0) {
        announce(
          p,"Takımını sonraki tur değiştirebilirsin."
        );
        return;
      }

      p.city=city;

      const pending=p.pending;
      p.pending=0;

      if (pending>0)
        addPoints(p,pending);

      announce(
        p,cities[city]+" takımına katıldı!","🚩"
      );

      dirty=true;

      console.log("JOIN",p.name,cities[city]);
    });

    c.on("like",d=>{
      if (connection!==c) return;

      const p=person(d);

      const n=Number(
        d.likeCount ??
        d.count ??
        d.like?.count ??
        d.data?.likeCount
      );

      if (!p || !Number.isFinite(n) || n<=0) {
        console.log("LIKE_FORMAT",JSON.stringify({
          likeCount:d.likeCount,
          count:d.count,
          totalLikeCount:d.totalLikeCount,
          hasUser:!!d.user
        }));
        return;
      }

      p.likes+=n;

      addPoints(p,n);

      console.log("LIKE",p.name,n,p.likes);
    });

    c.on("follow",d=>{
      if (connection!==c) return;

      const p=person(d);
      if (!p || p.followed) return;

      p.followed=true;
      addPoints(p,50);

      announce(p,"Takip etti! +50 puan","👤");

      voice(
        p.name+", takibin için teşekkür ederiz."
      );
    });

    c.on("share",d=>{
      if (connection!==c) return;

      const p=person(d);
      if (!p || p.shared) return;

      p.shared=true;
      addPoints(p,100);

      announce(p,"Yayını paylaştı! +100 puan","🔗");
    });

    c.on("gift",d=>{
      if (connection!==c) return;

      if (
        Number(
          d.giftType ??
          d.giftDetails?.giftType
        )===1 && !d.repeatEnd
      ) return;

      const p=person(d);
      if (!p) return;

      const g=giftPoints(d);
      const count=Math.max(
        1,Number(d.repeatCount)||1
      );

      const points=g.points*count;

      addPoints(p,points);

      lastGift={
        name:p.name,
        city:cities[p.city] || "",
        gift:g.name,
        icon:g.icon,
        points,
        count
      };

      io.emit("gift",lastGift);

      if (p.city>=0) {
        voice(
          p.name+", hediyen için teşekkürler. "+
          cities[p.city]+" takımına "+
          points+" puan kazandırdın."
        );
      } else {
        voice(
          p.name+", hediyen için teşekkürler. "+
          "Puanlarını kullanmak için şehrini yaz."
        );
      }

      dirty=true;

      console.log("GIFT",lastGift);
    });

    c.on("disconnected",()=>{
      if (connection!==c) return;

      online=false;
      dirty=true;
      retry();
    });

    c.on("error",e=>{
      console.log(String(e));
    });

    await c.connect();

    online=true;
    dirty=true;

    console.log("TikTok aktif:",username);

  } catch(e) {
    online=false;
    dirty=true;
    console.log(String(e));
    retry();
  } finally {
    connecting=false;
  }
}

io.on("connection",s=>{
  s.emit("state",state());
});

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  connect
);
