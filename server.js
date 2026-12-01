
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

const ROUND = 180000;
const MAX_HP = 10000;

const users = new Map();

let teams = freshTeams();
let round = 1;
let endTime = Date.now() + ROUND;
let online = false;
let connecting = false;
let connection;
let retryTimer;
let finishing = false;
let dirty = true;

let wins = { red: 0, blue: 0 };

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
        "İzleyici"
      ).slice(0, 50),
      team: null,
      score: 0,
      pending: 0,
      followed: false,
      shared: false
    });
  }

  return users.get(id);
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
      .slice(0,3)
      .map(p => ({
        name: p.name,
        team: p.team,
        score: p.score
      }))
  };
}

function notice(text) {
  io.emit("notice", text);
}

function voice(text) {
  io.emit("voice", text);
}

function attack(p, damage, type, icon, gift) {
  damage = Math.floor(Number(damage));

  if (!Number.isFinite(damage) || damage <= 0)
    return;

  if (!p.team || finishing) {
    p.pending += damage;
    return;
  }

  const enemy =
    p.team === "red" ? "blue" : "red";

  teams[p.team].score += damage;

  teams[enemy].hp = Math.max(
    0, teams[enemy].hp - damage
  );

  p.score += damage;

  dirty = true;

  io.emit("attack", {
    name: p.name,
    team: p.team,
    damage,
    type,
    icon,
    gift: gift || ""
  });

  if (teams[enemy].hp <= 0) {
    finishRound(p.team);
  }
}

function finishRound(winner) {
  if (finishing) return;

  finishing = true;

  if (!winner) {
    if (teams.red.score > teams.blue.score)
      winner = "red";

    else if (teams.blue.score > teams.red.score)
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

  if (winner !== "draw") {
    voice(
      "Tebrikler! " +
      teamName(winner) +
      " takım bu turun galibi!"
    );
  }

  dirty = true;

  setTimeout(() => {
    teams = freshTeams();

    for (const p of users.values()) {
      p.score = 0;
    }

    round++;
    endTime = Date.now() + ROUND;
    finishing = false;
    dirty = true;

    notice("Yeni mücadele başladı!");

    for (const p of users.values()) {
      if (finishing) break;

      if (p.team && p.pending > 0) {
        const pending = p.pending;
        p.pending = 0;

        attack(
          p, pending,
          "sword", "⚔️"
        );
      }
    }
  }, 6500);
}

setInterval(() => {
  if (!finishing && Date.now() >= endTime) {
    finishRound();
  }

  if (dirty) {
    io.emit("state", state());
    dirty = false;
  }
}, 250);

setInterval(() => {
  io.emit("state", state());
}, 3000);

function giftInfo(d) {
  const name = String(
    d.giftName ||
    d.giftDetails?.giftName ||
    "Hediye"
  );

  const g = normalize(name);

  if (/lion|aslan/.test(g))
    return {
      name, damage: 8000,
      type: "dragon", icon: "🐉"
    };

  if (/galaxy|galaksi/.test(g))
    return {
      name, damage: 4000,
      type: "meteor", icon: "☄️"
    };

  if (/donut|doughnut/.test(g))
    return {
      name, damage: 1000,
      type: "fire", icon: "🔥"
    };

  if (/tulip|lale/.test(g))
    return {
      name, damage: 500,
      type: "lightning", icon: "⚡"
    };

  if (/heart|kalp/.test(g))
    return {
      name, damage: 250,
      type: "power", icon: "💥"
    };

  if (/rose|gul/.test(g))
    return {
      name, damage: 100,
      type: "sword", icon: "⚔️"
    };

  return {
    name,
    damage: Math.max(
      100,
      (Number(
        d.diamondCount ??
        d.giftDetails?.diamondCount
      ) || 1) * 25
    ),
    type: "power",
    icon: "💥"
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

    const c = new C(username, {
      processInitialData: false
    });

    connection = c;

    c.on("chat", d => {
      if (connection !== c) return;

      const p = person(d);
      if (!p) return;

      const t = normalize(
        d.comment || d.content || ""
      );

      let team = null;

      if (["kirmizi","red","🔴","1"].includes(t))
        team = "red";

      if (["mavi","blue","🔵","2"].includes(t))
        team = "blue";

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
        p.name + " " +
        teamName(team) +
        " takıma katıldı!"
      );

      if (p.pending > 0) {
        const n = p.pending;
        p.pending = 0;

        attack(p,n,"sword","⚔️");
      }

      console.log("JOIN",p.name,team);
    });

    c.on("like", d => {
      if (connection !== c) return;

      const p = person(d);

      const n = Number(
        d.likeCount ??
        d.count ??
        d.like?.count ??
        d.data?.likeCount
      );

      if (!p || !Number.isFinite(n) || n <= 0) {
        console.log("LIKE_FORMAT",{
          likeCount: d.likeCount,
          count: d.count,
          totalLikeCount: d.totalLikeCount
        });
        return;
      }

      attack(p,n,"like","❤️");

      console.log("LIKE",p.name,n);
    });

    c.on("follow", d => {
      if (connection !== c) return;

      const p = person(d);

      if (!p || p.followed) return;

      p.followed = true;

      attack(p,50,"power","⭐");

      notice(p.name + " takip etti! +50 güç");

      voice(
        p.name +
        ", takibin için teşekkür ederiz."
      );
    });

    c.on("share", d => {
      if (connection !== c) return;

      const p = person(d);

      if (!p || p.shared) return;

      p.shared = true;

      attack(p,100,"power","⚡");

      notice(p.name + " yayını paylaştı!");
    });

    c.on("gift", d => {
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
        1, Number(d.repeatCount) || 1
      );

      const damage = g.damage * count;

      attack(
        p,damage,g.type,g.icon,g.name
      );

      notice(
        p.name + " " +
        g.name + " gönderdi!"
      );

      voice(
        p.name +
        ", hediyen için teşekkür ederiz. " +
        (p.team
          ? teamName(p.team) +
            " takımına destek oldun."
          : "Takımını seçmek için kırmızı veya mavi yaz.")
      );

      console.log(
        "GIFT",p.name,g.name,damage
      );
    });

    c.on("disconnected", () => {
      if (connection !== c) return;

      online = false;
      dirty = true;
      retry();
    });

    c.on("error", e => {
      console.log(String(e));
    });

    await c.connect();

    online = true;
    dirty = true;

    console.log("TikTok aktif:",username);

  } catch(e) {
    online = false;
    dirty = true;
    console.log(String(e));
    retry();
  } finally {
    connecting = false;
  }
}

io.on("connection", socket => {
  socket.emit("state",state());
});

server.listen(
  process.env.PORT || 10000,
  "0.0.0.0",
  connect
);
