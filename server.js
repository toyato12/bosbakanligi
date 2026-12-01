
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

const USERNAME =
  process.env.TIKTOK_USERNAME || "bosbakanligi";

const MAX_HP = 10000;
const ROUND_TIME = 180000;

const users = new Map();

let teams = freshTeams();
let wins = { red: 0, blue: 0 };
let round = 1;
let endTime = Date.now() + ROUND_TIME;
let finishing = false;
let online = false;
let connecting = false;
let connection;
let retryTimer;
let dirty = true;
let countdownSpoken = false;

function freshTeams() {
  return {
    red: { hp: MAX_HP, score: 0 },
    blue: { hp: MAX_HP, score: 0 }
  };
}

function normalize(t) {
  return String(t)
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .trim();
}

function teamName(team) {
  return team === "red"
    ? "Kırmızı"
    : "Mavi";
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
      name: String(
        d.nickname ||
        u.nickname ||
        d.uniqueId ||
        u.uniqueId ||
        "Savaşçı"
      ).slice(0,40),

      team: null,
      score: 0,
      pending: [],
      followed: false,
      shared: false
    });
  }

  return users.get(id);
}

function notice(text) {
  io.emit("notice", text);
}

function voice(text, priority = 1) {
  io.emit("voice", { text, priority });
}

function state() {
  const players = [...users.values()];

  return {
    teams,
    wins,
    maxHp: MAX_HP,
    round,
    endTime,
    now: Date.now(),
    online,
    finishing,

    redCount: players.filter(
      p => p.team === "red"
    ).length,

    blueCount: players.filter(
      p => p.team === "blue"
    ).length,

    top: players
      .filter(p => p.score > 0)
      .sort((a,b) => b.score-a.score)
      .slice(0,5)
      .map(p => ({
        name: p.name,
        team: p.team,
        score: p.score
      }))
  };
}

function attack(
  p, damage, type,
  icon, gift = ""
) {
  damage = Math.floor(Number(damage));

  if (!Number.isFinite(damage) ||
      damage <= 0) return;

  if (!p.team || finishing) {

    const last = p.pending.at(-1);

    if (last && type === "like" &&
        last.type === "like") {
      last.damage += damage;
    } else {
      p.pending.push({
        damage,type,icon,gift
      });
    }

    return;
  }

  const enemy =
    p.team === "red" ? "blue" : "red";

  const applied = Math.min(
    damage, teams[enemy].hp
  );

  teams[p.team].score += applied;

  teams[enemy].hp -= applied;

  p.score += applied;

  dirty = true;

  io.emit("attack", {
    name: p.name,
    team: p.team,
    damage: applied,
    type,
    icon,
    gift
  });

  if (teams[enemy].hp <= 0) {
    finishRound(p.team);
  }
}

function flushPending(p) {
  while (
    p.team &&
    !finishing &&
    p.pending.length
  ) {
    const a = p.pending.shift();

    attack(
      p,a.damage,a.type,
      a.icon,a.gift
    );
  }
}

function finishRound(winner) {
  if (finishing) return;

  finishing = true;

  if (!winner) {

    if (teams.red.score > teams.blue.score)
      winner = "red";

    else if (
      teams.blue.score > teams.red.score
    )
      winner = "blue";

    else winner = "draw";
  }

  if (winner !== "draw") {
    wins[winner]++;
  }

  io.emit("champion", {
    winner,
    round,
    teams
  });

  if (winner === "draw") {

    if (teams.red.score > 0) {
      voice(
        "Mücadele beraberlikle sonuçlandı!",
        3
      );
    }

  } else {

    voice(
      "Ve zafer! " +
      teamName(winner) +
      " takım bu turun şampiyonu!",
      3
    );

  }

  dirty = true;

  setTimeout(() => {

    teams = freshTeams();

    for (const p of users.values()) {
      p.score = 0;
    }

    round++;

    endTime = Date.now() + ROUND_TIME;

    finishing = false;
    countdownSpoken = false;
    dirty = true;

    notice(
      "Yeni tur başladı! Takımını seç!"
    );

    for (const p of users.values()) {
      if (finishing) break;
      flushPending(p);
    }

  },6500);
}

setInterval(() => {

  const remaining =
    endTime - Date.now();

  if (!finishing &&
      remaining <= 10000 &&
      remaining > 0 &&
      !countdownSpoken) {

    countdownSpoken = true;

    if (
      teams.red.score +
      teams.blue.score > 0
    ) {
      voice(
        "Dikkat savaşçılar! Son on saniye!",
        2
      );
    }
  }

  if (!finishing && remaining <= 0) {
    finishRound();
  }

  if (dirty) {
    io.emit("state",state());
    dirty = false;
  }

},250);

setInterval(() => {
  io.emit("state",state());
},3000);

function giftInfo(d) {

  const name = String(
    d.giftName ||
    d.giftDetails?.giftName ||
    "Hediye"
  );

  const g = normalize(name);

  if (/lion|aslan/.test(g))
    return {
      name,damage:8000,
      type:"dragon",icon:"🐉",
      speech:"Ejderhanın gücü serbest kaldı!"
    };

  if (/galaxy|galaksi/.test(g))
    return {
      name,damage:4000,
      type:"meteor",icon:"☄️",
      speech:"Dikkat! Dev meteor saldırısı!"
    };

  if (/donut|doughnut/.test(g))
    return {
      name,damage:1000,
      type:"fire",icon:"🔥",
      speech:"Dev ateş topu saldırısı!"
    };

  if (/tulip|lale/.test(g))
    return {
      name,damage:500,
      type:"lightning",icon:"⚡",
      speech:"Yıldırım saldırısı!"
    };

  if (/heart|kalp/.test(g))
    return {
      name,damage:250,
      type:"power",icon:"💥",
      speech:"Güçlü darbe!"
    };

  if (/rose|gul/.test(g))
    return {
      name,damage:100,
      type:"sword",icon:"⚔️",
      speech:"Kılıç saldırısı!"
    };

  return {
    name,
    damage:Math.max(
      100,
      (Number(
        d.diamondCount ??
        d.giftDetails?.diamondCount
      ) || 1)*25
    ),
    type:"power",
    icon:"💥",
    speech:"Özel saldırı!"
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

    const c = new C(USERNAME,{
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

      let team = null;

      if (
        ["kirmizi","red","1","🔴"].includes(t)
      ) team = "red";

      if (
        ["mavi","blue","2","🔵"].includes(t)
      ) team = "blue";

      if (!team || p.team === team) return;

      if (p.team && p.score > 0) {
        notice(
          p.name +
          ", takımını sonraki tur değiştirebilirsin."
        );
        return;
      }

      p.team = team;

      dirty = true;

      notice(
        p.name + ", " +
        teamName(team) +
        " takımına katıldı!"
      );

      voice(
        p.name + "! " +
        teamName(team) +
        " takımın saflarına hoş geldin!",
        1
      );

      flushPending(p);

      console.log("JOIN",p.name,team);

    });

    c.on("like",d => {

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
          n <= 0) {

        console.log("LIKE_FORMAT",{
          likeCount:d.likeCount,
          count:d.count,
          totalLikeCount:d.totalLikeCount
        });

        return;
      }

      attack(p,n,"like","❤️");

      console.log("LIKE",p.name,n);

    });

    c.on("follow",d => {

      if (connection !== c) return;

      const p = person(d);

      if (!p || p.followed) return;

      p.followed = true;

      attack(p,50,"power","⭐");

      notice(p.name+" takip etti!");

      voice(
        "Yeni bir savaşçı! " +
        p.name +
        ", takibin için teşekkürler!",
        2
      );

    });

    c.on("share",d => {

      if (connection !== c) return;

      const p = person(d);

      if (!p || p.shared) return;

      p.shared = true;

      attack(p,100,"power","⚡");

      notice(p.name+" yayını paylaştı!");

      voice(
        p.name +
        ", desteğin için teşekkürler!",
        1
      );

    });

    c.on("gift",d => {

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

      const damage = g.damage * count;

      notice(
        p.name+" • "+g.name+
        " × "+count
      );

      if (p.team) {

        voice(
          p.name+"! "+g.speech+
          " "+teamName(p.team)+
          " takımına destek!",
          3
        );

      } else {

        voice(
          p.name+
          ", hediyen için teşekkürler! "+
          "Takımını seçmek için bir veya iki yaz!",
          3
        );

      }

      attack(
        p,damage,g.type,g.icon,g.name
      );

      console.log(
        "GIFT",p.name,g.name,damage
      );

    });

    c.on("disconnected",() => {

      if (connection !== c) return;

      online = false;
      dirty = true;

      retry();

    });

    c.on("error",e => {
      console.log(String(e));
    });

    await c.connect();

    online = true;
    dirty = true;

    console.log("TikTok aktif:",USERNAME);

  } catch(e) {

    online = false;
    dirty = true;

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
