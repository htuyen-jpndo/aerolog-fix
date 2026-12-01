(function () {
  // Dev (Vercel/Render) — bật lại khi deploy, đừng xóa
  // window.API_URL = "https://flight-report-be.onrender.com";
  // Production (EC2) — bật lại khi deploy, đừng xóa
  // window.API_URL = "http://18.181.46.115:5000";
  window.API_URL = "http://localhost:5000";
  window.ENV = "local";
  console.warn("[config] ENV:", window.ENV, "| API_URL:", window.API_URL);
})();
