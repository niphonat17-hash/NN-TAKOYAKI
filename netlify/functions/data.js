// netlify/functions/data.js
// API ฝั่งหลังบ้าน: เก็บข้อมูลร้านทั้งหมด (รายการ, เมนู, หมวดรายจ่าย) ไว้ใน Netlify Blobs
// ก้อนข้อมูลเดียว ใช้ร่วมกันทั้ง 2 คน เพื่อให้ข้อมูลซิงค์กันทุกเครื่อง

const { getStore } = require("@netlify/blobs");

const PIN = "1997";
const STORE_NAME = "shop-finance";
const KEY = "state";

const DEFAULT_STATE = {
  channels: ["ในหมู่บ้าน", "Line Man", "Grab"],
  menus: [
    { id: "menu-chicken", name: "ไก่", emoji: "🍗" },
    { id: "menu-tako", name: "ทาโกะ", emoji: "🍡" },
  ],
  expenseCategories: [
    { id: "cat-ingredients", name: "ค่าวัตถุดิบ", emoji: "🛒" },
    { id: "cat-equipment", name: "ค่าอุปกรณ์", emoji: "🧰" },
  ],
  people: ["ผม", "แฟน"],
  transactions: [],
  updatedAt: null,
};

function getBlobStore() {
  // โดยปกติ Netlify จะตั้งค่าตัวแปรเหล่านี้ให้อัตโนมัติ แต่บางไซต์ตรวจจับไม่ได้
  // จึงรองรับการตั้งค่าด้วยตัวเองผ่าน Environment Variables เป็นทางเลือกสำรอง
  const siteID = process.env.NETLIFY_SITE_ID || process.env.SITE_ID;
  const token = process.env.NETLIFY_API_TOKEN || process.env.BLOBS_TOKEN;

  if (siteID && token) {
    return getStore({ name: STORE_NAME, siteID, token });
  }
  return getStore(STORE_NAME);
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, X-Shop-Pin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    },
    body: JSON.stringify(body),
  };
}

exports.handler = async (event) => {
  try {
    const params = event.queryStringParameters || {};

    if (event.httpMethod === "OPTIONS") {
      return jsonResponse(200, { ok: true });
    }

    // โหมดตรวจสอบว่า Netlify เห็นค่า Environment Variables ที่ตั้งไว้หรือไม่ (ไม่โชว์ค่าจริง)
    // เข้าผ่าน: /api/data?debug=1&pin=1997
    if (event.httpMethod === "GET" && params.debug === "1") {
      if (params.pin !== PIN) {
        return jsonResponse(401, { error: "PIN ไม่ถูกต้อง" });
      }
      const siteID = process.env.NETLIFY_SITE_ID || process.env.SITE_ID;
      const token = process.env.NETLIFY_API_TOKEN || process.env.BLOBS_TOKEN;
      return jsonResponse(200, {
        siteIDPresent: !!siteID,
        siteIDPreview: siteID ? siteID.slice(0, 8) + "..." : null,
        tokenPresent: !!token,
        tokenLength: token ? token.length : 0,
        usingExplicitConfig: !!(siteID && token),
      });
    }

    const store = getBlobStore();

    if (event.httpMethod === "GET") {
      const existing = await store.get(KEY, { type: "json" });
      if (!existing) {
        await store.setJSON(KEY, DEFAULT_STATE);
        return jsonResponse(200, DEFAULT_STATE);
      }
      return jsonResponse(200, existing);
    }

    if (event.httpMethod === "POST") {
      const pin = event.headers["x-shop-pin"] || event.headers["X-Shop-Pin"];
      if (pin !== PIN) {
        return jsonResponse(401, { error: "PIN ไม่ถูกต้อง" });
      }

      // โหมดตรวจสอบ PIN เฉยๆ ไม่บันทึกข้อมูลใดๆ — ใช้ตอนล็อกอินเข้าระบบ
      if (params.verify === "1") {
        return jsonResponse(200, { ok: true });
      }

      let payload;
      try {
        payload = JSON.parse(event.body || "{}");
      } catch (e) {
        return jsonResponse(400, { error: "ข้อมูลที่ส่งมาไม่ถูกต้อง (parse error)" });
      }

      const current = (await store.get(KEY, { type: "json" })) || DEFAULT_STATE;

      const nextState = {
        channels: payload.channels || current.channels,
        menus: payload.menus || current.menus,
        expenseCategories: payload.expenseCategories || current.expenseCategories,
        people: payload.people || current.people,
        transactions: payload.transactions || current.transactions,
        updatedAt: new Date().toISOString(),
      };

      await store.setJSON(KEY, nextState);
      return jsonResponse(200, nextState);
    }

    return jsonResponse(405, { error: "Method not allowed" });
  } catch (err) {
    // ดักจับข้อผิดพลาดที่ไม่คาดคิดทั้งหมด (เช่น Blobs ใช้งานไม่ได้ชั่วคราว)
    // แทนที่จะให้ฟังก์ชันล่มแบบไม่มีคำอธิบาย จะตอบ 500 พร้อมรายละเอียดกลับมา
    return jsonResponse(500, {
      error: "เกิดข้อผิดพลาดที่ระบบหลังบ้าน",
      detail: err && err.message ? err.message : String(err),
    });
  }
};
