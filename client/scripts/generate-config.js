/**
 * Build script: tạo config.js từ biến môi trường
 *
 * Biến môi trường:
 *   API_URL_DEV  - cho môi trường dev (Vercel/Render)
 *   API_URL_PROD - cho môi trường production (EC2)
 *   API_URL      - fallback chung (nếu không dùng _DEV/_PROD)
 *
 * Cách dùng:
 *   npm run build:dev   → dùng API_URL_DEV hoặc API_URL
 *   npm run build:prod  → dùng API_URL_PROD hoặc API_URL
 */
const fs = require("fs");
const path = require("path");

// Hỗ trợ --env=dev hoặc --env=prod
const envArg = process.argv.find((a) => a.startsWith("--env="));
let envName = envArg ? envArg.split("=")[1] : null;
// Vercel = luôn dùng dev
if (process.env.VERCEL) {
  envName = "dev";
}
const envFile = envName ? path.join(__dirname, "..", `.env.${envName}`) : null;

if (envFile && fs.existsSync(envFile)) {
  require("dotenv").config({ path: envFile });
  console.log("Loaded env from:", envFile);
} else {
  require("dotenv").config();
  // Fallback: .env.prod không có thì dùng .env (cho EC2)
  if (envName === "prod" && !process.env.API_URL_PROD && process.env.API_URL) {
    process.env.API_URL_PROD = process.env.API_URL;
  }
}

// Chọn URL theo môi trường
let apiUrl;
let envLabel;
if (envName === "dev") {
  apiUrl = process.env.API_URL_DEV || process.env.API_URL || process.env.VITE_API_URL;
  envLabel = "development";
} else if (envName === "prod") {
  apiUrl = process.env.API_URL_PROD || process.env.API_URL || process.env.VITE_API_URL;
  envLabel = "production";
  // BẮT BUỘC: build prod phải có API_URL_PROD
  if (!process.env.API_URL_PROD && !process.env.API_URL) {
    console.error("\n❌ LỖI: Build production cần API_URL_PROD trong .env.prod hoặc biến môi trường");
    process.exit(1);
  }
  // CẢNH BÁO: prod không được trỏ vào API dev
  const lower = (apiUrl || "").toLowerCase();
  if (lower.includes("-dev") || lower.includes("dev.") || lower.includes("staging")) {
    console.error("\n❌ LỖI: API_URL_PROD đang trỏ vào dev/staging. Production phải dùng API production!");
    console.error("   Hiện tại:", apiUrl);
    process.exit(1);
  }
} else {
  // Không có --env: dùng API_URL hoặc API_URL_PROD (cho EC2 dùng .env)
  apiUrl = process.env.API_URL || process.env.API_URL_PROD || process.env.VITE_API_URL;
  envLabel = process.env.API_URL_PROD ? "production" : "unknown";
}

if (!apiUrl) {
  // apiUrl = "";
  // Chưa cấu hình API remote thì trỏ về backend local
  apiUrl = "http://localhost:5000";
  envLabel = "local";
}
const url = String(apiUrl).replace(/\/+$/, "");
const js = `(function(){
  // window.API_URL="https://flight-report-be.onrender.com";
  // window.API_URL="http://18.181.46.115:5000";
  window.API_URL="${url.replace(/"/g, '\\"')}";
  window.ENV="${envLabel}";
  console.warn("[config] ENV:",window.ENV,"| API_URL:",window.API_URL);
})();`;

const outDir = path.join(__dirname, "..");
const outPath = path.join(outDir, "config.js");

fs.writeFileSync(outPath, js, "utf8");

// Cache-busting: thêm ?v=timestamp vào config.js trong các file HTML
const version = Date.now();
const htmlFiles = [
  "pages/landing/landing1.html",
  "pages/landing/landing.html",
  "pages/landing/new_jdoLP.html",
  "pages/auth/signup.html",
  "pages/auth/login.html",
  "pages/auth/loading.html",
  "pages/auth/forgot.html",
  "pages/auth/reset.html",
  "pages/auth/reset-code.html",
  "pages/home/home.html",
  "pages/data/index.html",
  "pages/admin/index.html",
  "pages/profile/index.html",
  "pages/payment/payment.html",
  "pages/template/registrationPage/registrationPage.html",
  "pages/template/template1/template1.html",
  "pages/template/template4/template4.html",
  "pages/template/accumulatedPage/accumulatePage.html",
  "features/reports/maintenance/maintenance.html",
];
for (const rel of htmlFiles) {
  const p = path.join(outDir, rel);
  if (fs.existsSync(p)) {
    let content = fs.readFileSync(p, "utf8");
    content = content.replace(/config\.js(\?v=\d+)?/g, `config.js?v=${version}`);
    // Cache-bust script.js (auth) để tránh dùng bản cache cũ
    content = content.replace(/features\/auth\/script\.js(\?v=\d+)?/g, `features/auth/script.js?v=${version}`);
    fs.writeFileSync(p, content, "utf8");
  }
}

console.log("✓ Generated config.js | ENV:", envLabel, "| API_URL:", url);
