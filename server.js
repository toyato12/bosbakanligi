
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

const users = new Map();

const signs = [
  "koç","boğa","ikizler","yengeç",
  "aslan","başak","terazi","akrep",
  "yay","oğlak","kova","balık"
];

let online = false;
let connecting = false;
let retryTimer;
let connection;
let lastGift = null;
let roomId = null;

function person(d) {

  const u = d.user || {};

  const id = String(
    d.userId || u.userId ||
    u.id || d.uniqueId ||
    u.uniqueId || d.secUid ||
    u.secUid || ""
  );

  if (!id) return null;

  if (!users.has(id)) {

    users.set(id,{
      id,
      name: String(
        d.nickname || u.nickname ||
        d.uniqueId || u.uniqueId ||
        "Misafir"
      ).slice(0,60),

      likes:0,
      sign:"",
      follow:false,
      share:false,
      commentTime:0,
      welcome:0
    });

  }

  return users.get(id);

}

function notice(p,message){

  io.emit("notice",{
    name:p.name,
    message
  });

}

function voice(text,priority=1){

  io.emit("voice",{text,priority});

}

function reward(p,type,reason,paid=false){

  io.emit("reading",{
    name:p.name,
    sign:p.sign,
    type,
    reason,
    paid
  });

}

function retry(){

  clearTimeout(retryTimer);

  retryTimer=setTimeout(connect,15000);

}

async function connect(){

  if(online || connecting)return;

  connecting=true;

  try{

    const C =
      lib.TikTokLiveConnection ||
      lib.WebcastPushConnection;

    const c=new C(username,{
      processInitialData:false
    });

    connection=c;

    // YAYINA KATILMA

    c.on("member",d=>{

      const p=person(d);

      if(!p)return;

      if(Date.now()-p.welcome>120000){

        p.welcome=Date.now();

        notice(p,"aramıza hoş geldin!");

      }

    });

    // KISISEL BEGENI SAYACI

    c.on("like",d=>{

      const p=person(d);

      const raw=
        d.likeCount ??
        d.count ??
        d.like?.count ??
        d.data?.likeCount;

      const n=Number(raw);

      if(!p || !Number.isFinite(n) || n<=0){

        console.log(
          "LIKE_FORMAT:",
          JSON.stringify({
            likeCount:d.likeCount,
            count:d.count,
            totalLikeCount:d.totalLikeCount,
            hasUser:!!d.user
          })
        );

        return;

      }

      const old=p.likes;

      p.likes+=n;

      console.log(
        "LIKE:",
        p.name,
        "+"+n,
        "TOPLAM:",
        p.likes
      );

      io.emit("likes",{
        name:p.name,
        count:p.likes
      });

      for(const [goal,type] of [

        [100,"daily"],
        [500,"love"],
        [1000,"triple"]

      ]){

        if(old<goal && p.likes>=goal){

          reward(
            p,type,
            goal+" beğeni ödülü"
          );

          notice(
            p,goal+" beğeni hedefini tamamladın!"
          );

          voice(
            p.name+", "+goal+
            " beğenin için teşekkür ederiz.",
            1
          );

        }

      }

    });

    // TAKIP

    c.on("follow",d=>{

      const p=person(d);

      if(!p || p.follow)return;

      p.follow=true;

      notice(p,"takibin için teşekkürler!");

      voice(
        p.name+
        ", ailemize hoş geldin. Takibin için teşekkür ederiz.",
        2
      );

      reward(p,"luck","Takip ödülü");

    });

    // PAYLASIM

    c.on("share",d=>{

      const p=person(d);

      if(!p || p.share)return;

      p.share=true;

      notice(p,"paylaşımın için teşekkürler!");

      voice(
        p.name+
        ", yayınımızı paylaştığın için teşekkür ederiz.",
        2
      );

      reward(p,"wish","Paylaşım ödülü");

    });

    // BURC YORUMLARI

    c.on("chat",d=>{

      const p=person(d);

      if(!p)return;

      const comment=String(
        d.comment || d.content || ""
      );

      const normalize=t=>
        t.toLocaleLowerCase("tr")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g,"")
        .replace(/ı/g,"i");

      const words=normalize(comment)
        .split(/[^a-z]+/);

      const sign=signs.find(
        s=>words.includes(normalize(s))
      );

      if(!sign)return;

      p.sign=sign;

      // Ayni kisi 60 saniyede bir
      // yeni burc karti isteyebilir.

      if(Date.now()-p.commentTime<60000)
        return;

      p.commentTime=Date.now();

      console.log(
        "BURC:",
        p.name,
        sign
      );

      notice(
        p,sign+" burcu kartın sıraya alındı!"
      );

      reward(
        p,"zodiac",
        sign+" burcu yorumu"
      );

    });

    // HEDIYELER

    c.on("gift",d=>{

      if(
        Number(
          d.giftType ??
          d.giftDetails?.giftType
        )===1 && !d.repeatEnd
      )return;

      const p=person(d);

      if(!p)return;

      const gift=String(
        d.giftName ||
        d.giftDetails?.giftName ||
        "Hediye"
      );

      const g=gift.toLowerCase();

      const count=Number(d.repeatCount)||1;

      let type="special";
      let icon="🎁";
      let label=gift;

      if(/lion|aslan/.test(g)){

        type="vip";
        icon="🦁";
        label="Aslan";

      }else if(/galaxy|galaksi/.test(g)){

        type="galaxy";
        icon="🌌";
        label="Galaksi";

      }else if(/donut|doughnut/.test(g)){

        type="triple";
        icon="🍩";
        label="Donut";

      }else if(/coffee|kahve/.test(g)){

        type="career";
        icon="☕";
        label="Kahve";

      }else if(/butterfly|kelebek/.test(g)){

        type="change";
        icon="🦋";
        label="Kelebek";

      }else if(/tulip|lale/.test(g)){

        type="wish";
        icon="🌷";
        label="Lale";

      }else if(/heart|kalp/.test(g)){

        type="love";
        icon="❤️";
        label="Kalp";

      }else if(/rose|gül/.test(g)){

        type="daily";
        icon="🌹";
        label="Gül";

      }

      lastGift={
        name:p.name,
        gift:label,
        icon,
        count
      };

      console.log(
        "GIFT:",
        p.name,
        label,
        count
      );

      io.emit("giftInfo",lastGift);

      notice(
        p,label+" hediyen için teşekkürler!"
      );

      voice(
        p.name+", "+count+
        " adet "+label+
        " hediyen için çok teşekkür ederiz.",
        3
      );

      reward(
        p,type,
        icon+" "+label+" × "+count,
        true
      );

    });

    c.on("disconnected",()=>{

      if(connection!==c)return;

      online=false;

      io.emit("status",false);

      retry();

    });

    c.on("error",e=>{

      console.log(String(e));

    });

    const state=await c.connect();

    if(
      state?.roomId &&
      roomId &&
      state.roomId!==roomId
    ){

      users.clear();

      lastGift=null;

      io.emit("giftInfo",null);

    }

    roomId=state?.roomId || roomId;

    online=true;

    io.emit("status",true);

    console.log(
      "TikTok bağlantısı aktif:",
      username
    );

  }catch(e){

    online=false;

    io.emit("status",false);

    console.log(String(e));

    retry();

  }finally{

    connecting=false;

  }

}

io.on("connection",s=>{

  s.emit("status",online);

  s.emit("giftInfo",lastGift);

});

server.listen(
  process.env.PORT||10000,
  "0.0.0.0",
  connect
);
