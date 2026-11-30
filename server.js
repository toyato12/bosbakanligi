
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { TikTokLiveConnection } = require("tiktok-live-connector");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const username = "bosbakanligi";
const userSigns = new Map();
const welcomed = new Map();

let connection;
let connected = false;
let connecting = false;
let retryTimer;

const signs = [
  "koç","boğa","ikizler","yengeç",
  "aslan","başak","terazi","akrep",
  "yay","oğlak","kova","balık"
];

function getUser(data) {
  return String(
    data.uniqueId ||
    data.user?.uniqueId ||
    "Misafir"
  );
}

function getName(data) {
  return String(
    data.nickname ||
    data.user?.nickname ||
    getUser(data)
  ).slice(0,60);
}

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connectTikTok,15000);
}

async function connectTikTok() {
  if(connecting || connected) return;

  connecting = true;

  try {
    connection = new TikTokLiveConnection(username,{
      processInitialData:false
    });

    connection.on("member",data=>{
      const user = getUser(data);
      const now = Date.now();

      if(now - (welcomed.get(user)||0) < 120000) return;

      if(welcomed.size > 5000) welcomed.clear();

      welcomed.set(user,now);

      io.emit("welcome",{
        user,
        nickname:getName(data)
      });
    });

    connection.on("follow",data=>{
      io.emit("follow",{
        user:getUser(data),
        nickname:getName(data)
      });
    });

    connection.on("chat",data=>{
      const user = getUser(data);

      const comment = String(data.comment||"")
        .toLocaleLowerCase("tr-TR");

      const words = comment.split(/[^\p{L}]+/u);

      const sign = signs.find(s=>words.includes(s));

      if(sign){
        if(userSigns.size > 5000) userSigns.clear();

        userSigns.set(user,sign);

        io.emit("burc",{
          user,
          nickname:getName(data),
          sign
        });
      }
    });

    connection.on("gift",data=>{
      const giftType = data.giftType ??
        data.giftDetails?.giftType;

      if(giftType === 1 && !data.repeatEnd) return;

      const user = getUser(data);

      const giftName = String(
        data.giftName ||
        data.giftDetails?.giftName ||
        "Hediye"
      );

      const count = Number(data.repeatCount)||1;

      const diamonds = Number(
        data.diamondCount ||
        data.giftDetails?.diamondCount ||
        0
      ) * count;

      let type = "gunluk";

      if(/heart|kalp/i.test(giftName)){
        type = "ask";
      }

      if(diamonds >= 20){
        type = "detayli";
      }

      io.emit("fal",{
        user,
        nickname:getName(data),
        giftName,
        count,
        diamonds,
        type,
        sign:userSigns.get(user)||""
      });
    });

    connection.on("disconnected",()=>{
      connected = false;
      io.emit("status","offline");
      retry();
    });

    connection.on("error",error=>{
      console.log("TikTok:",String(error));
    });

    await connection.connect();

    connected = true;
    clearTimeout(retryTimer);

    console.log("TikTok baglandi");
    io.emit("status","connected");

  }catch(error){

    connected = false;

    console.log("Baglanti hatasi:",String(error));

    io.emit("status","offline");

    retry();

  }finally{

    connecting = false;

  }
}

io.on("connection",socket=>{
  socket.emit(
    "status",
    connected?"connected":"offline"
  );
});

app.get("/health",(req,res)=>{
  res.json({
    running:true,
    connected
  });
});

server.listen(
  process.env.PORT||10000,
  "0.0.0.0",
  ()=>{
    console.log("Kaderin Fisiltisi hazir");
    connectTikTok();
  }
);
