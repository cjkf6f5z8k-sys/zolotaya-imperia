require("dotenv").config();
const express = require("express");
const { Bot } = require("grammy");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const token = process.env.BOT_TOKEN;
const demoMode = process.env.DEMO_MODE === "true";
if (!token && !demoMode) {
  console.error("Set BOT_TOKEN in .env. See README.md");
  process.exit(1);
}
const bot = token ? new Bot(token) : null;
const dbFile = path.join(__dirname, "players.json");
let players = {};
try { players = JSON.parse(fs.readFileSync(dbFile, "utf8")); } catch {}
function save() { fs.writeFileSync(dbFile, JSON.stringify(players, null, 2)); }

function verifyInitData(initData) {
  if (demoMode && (!initData || initData === "demo")) return { id: 100001, first_name: "Игрок (демо)" };
  if (!token || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const checkString = [...params.entries()].sort(([a],[b]) => a.localeCompare(b))
    .map(([k,v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  const calculated = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
  const a = Buffer.from(calculated, "hex"), b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || Date.now()/1000 - authDate > 86400) return null;
  try { return JSON.parse(params.get("user") || "null"); } catch { return null; }
}

function getPlayer(user) {
  const id = String(user.id);
  if (!players[id]) players[id] = { coins: 0, perClick: 1, auto: 0, level: 1, vip: false, name: user.first_name || "Игрок" };
  return players[id];
}
function auth(req, res, next) {
  const user = verifyInitData(req.headers["x-telegram-init-data"]);
  if (!user) return res.status(401).json({ error: "Не удалось проверить Telegram. Открой игру через бота." });
  req.user = user; req.player = getPlayer(user); next();
}
app.get("/api/state", auth, (req,res) => res.json(req.player));
app.post("/api/click", auth, (req,res) => {
  req.player.coins += req.player.perClick;
  save(); res.json(req.player);
});
app.post("/api/upgrade", auth, (req,res) => {
  const type = req.body.type;
  const costs = { click: Math.floor(25 * Math.pow(1.7, req.player.level-1)), auto: Math.floor(100 * Math.pow(1.8, req.player.auto)) };
  if (!["click","auto"].includes(type)) return res.status(400).json({error:"Неизвестное улучшение"});
  const cost = costs[type];
  if (req.player.coins < cost) return res.status(400).json({error:"Недостаточно монет"});
  req.player.coins -= cost;
  if (type === "click") { req.player.perClick += 1; req.player.level += 1; }
  else req.player.auto += 1;
  save(); res.json(req.player);
});
app.post("/api/invoice", auth, async (req,res) => {
  if (!bot) return res.status(503).json({error:"Платежи доступны после подключения Telegram-бота."});
  const products = {
    coins1: { title: "Мешок золота", description: "1 000 игровых золотых монет", stars: 10, coins: 1000 },
    coins2: { title: "Сундук золота", description: "10 000 игровых золотых монет", stars: 50, coins: 10000 },
    vip: { title: "VIP-статус", description: "VIP-статус и бонус 5 000 золотых монет", stars: 100, coins: 5000 }
  };
  const item = products[req.body.product];
  if (!item) return res.status(400).json({error:"Такого товара нет"});
  const payload = `${req.user.id}:${req.body.product}:${crypto.randomUUID()}`;
  try {
    await bot.api.sendInvoice(req.user.id, item.title, item.description, payload, "XTR", [{label:item.title, amount:item.stars}]);
    res.json({ok:true, message:"Счёт отправлен в чат с ботом. Вернись в чат и оплати его."});
  } catch (e) {
    console.error(e);
    res.status(500).json({error:"Не удалось отправить счёт. Сначала нажми Start в чате с ботом."});
  }
});

if (bot) {
  bot.on("pre_checkout_query", async ctx => {
    await ctx.answerPreCheckoutQuery(true);
  });
  bot.on("message:successful_payment", async ctx => {
    const payment = ctx.message.successful_payment;
    const [userId, product] = payment.invoice_payload.split(":");
    const user = players[userId];
    if (!user) return ctx.reply("Оплата получена. Напиши /start, чтобы активировать профиль.");
    const grants = { coins1: 1000, coins2: 10000, vip: 5000 };
    if (grants[product]) user.coins += grants[product];
    if (product === "vip") user.vip = true;
    save();
    await ctx.reply("Оплата прошла! Покупка добавлена в твою Золотую империю 👑");
  });
  bot.command("start", async ctx => {
    await ctx.reply("Добро пожаловать в «Золотую империю»! Открой игру кнопкой ниже.", {
      reply_markup: { keyboard: [[{ text: "👑 Играть", web_app: { url: process.env.PUBLIC_URL || "https://example.com" } }]], resize_keyboard: true }
    });
  });
  bot.catch(err => console.error("Bot error:", err));
  bot.start().catch(console.error);
}

app.get("/health", (_,res) => res.send("Золотая империя работает"));
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Game server listening on ${port}`));