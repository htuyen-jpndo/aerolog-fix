let map = null;
let marker = null;
let geocoder = null;

function toast(message, type) {
  if (typeof showToast === "function") return showToast(message, type);
  // Fallback if toast isn't available on the page
  if (type === "error") return alert(message);
  console.log(message);
}

function getAddressInput() {
  return (
    document.getElementById("flightLocation") ||
    document.getElementById("maintenancePlace")
  );
}

/* ======================================================
   CLICK 📍 → mở mini map + LẤY GPS + ĐIỀN ĐỊA CHỈ
   (wired at bottom with guards)
====================================================== */

/* ======================================================
   KHỞI TẠO MINI MAP INLINE
====================================================== */
window.initMiniMap = function (err) {
  if (err && (err.code === 403 || err.code === 7)) {
    console.warn("Google Maps API error:", err.code, err.message || err);
    return;
  }
  try {
    if (typeof google === "undefined" || !google.maps) {
      console.warn("Google Maps API not loaded (403 or network error). Map will be disabled.");
      return;
    }
  } catch (e) {
    console.warn("Google Maps init error:", e);
    return;
  }

  try {
    geocoder = new google.maps.Geocoder();

    const defaultPos = { lat: 10.8231, lng: 106.6297 }; // fallback

    map = new google.maps.Map(document.getElementById("miniMap"), {
    center: defaultPos,
    zoom: 16,
    disableDefaultUI: true,
  });

  marker = new google.maps.Marker({
    position: defaultPos,
    map,
    draggable: true,
  });

  // Click map để đổi vị trí
  map.addListener("click", (e) => {
    updateMarkerAndAddress(e.latLng.lat(), e.latLng.lng());
  });

  marker.addListener("dragend", (e) => {
    updateMarkerAndAddress(e.latLng.lat(), e.latLng.lng());
  });
  } catch (e) {
    console.warn("Google Maps init error (403/API key):", e);
  }
};

/* Handle Google Maps 403 / auth failure */
window.gm_authFailure = function () {
  console.warn("Google Maps API: 403 Forbidden. Check API key and billing.");
};
// window.addEventListener("load", () => {
//     if (typeof initMiniMap === "function") initMiniMap();
// });

/* ======================================================
   LẤY GPS & ĐẶT MARKER + ĐỊA CHỈ
====================================================== */
// function moveToGPS() {
//   if (!navigator.geolocation) {
//     alert("ブラウザが位置情報をサポートしていません。");
//     return;
//   }

//   navigator.geolocation.getCurrentPosition(
//     (pos) => {
//       const lat = pos.coords.latitude;
//       const lng = pos.coords.longitude;

//       updateMarkerAndAddress(lat, lng);
//       map.setCenter({ lat, lng });
//     },
//     () => alert("位置情報の取得に失敗しました。")
//   );
// }
async function checkPermission() {
  if (!navigator.permissions) return "unknown";

  try {
    const status = await navigator.permissions.query({ name: "geolocation" });

    // iOS Safari đôi khi trả nhầm "prompt" dù user đã reject
    if (status.state === "denied") return "denied";
    if (status.state === "granted") return "granted";

    return "prompt"; // luôn OK để gọi geolocation
  } catch {
    return "unknown";
  }
}

function handlePCGPS() {
  if (!map) {
    toast("地図が読み込まれていません。", "error");
    return;
  }
  if (!navigator.geolocation) {
    toast("PCブラウザは位置情報を取得できません。", "error");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      updateMarkerAndAddress(lat, lng);
      map.setCenter({ lat, lng });
    },
    () => {
      toast("PCでの位置情報取得に失敗しました。", "error");
    }
  );
}
function handleMobileGPS() {
  if (!map) {
    toast("地図が読み込まれていません。", "error");
    return;
  }
  // Bắt buộc phải HTTPS
  if (location.protocol !== "https:" && location.hostname !== "localhost") {
    toast("📵 モバイルではHTTPS接続が必要です。", "error");
    return;
  }

  if (!navigator.geolocation) {
    toast("📵 このデバイスは位置情報をサポートしていません。", "error");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;

      updateMarkerAndAddress(lat, lng);
      map.setCenter({ lat, lng });
      toast("📍 現在地を取得しました");
    },

    async (err) => {
      console.warn("Mobile GPS error:", err);

      // Trường hợp iPhone bị chặn quyền
      if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        toast(
          "📱 iPhone設定 → Safari → 位置情報 → “このWebサイト” を許可してください。",
          "error"
        );
      } else {
        toast("⚠️ GPS取得失敗。IP位置情報を使用します…");
      }

      // FALLBACK: IP Location để map vẫn hoạt động
      try {
        const res = await fetch("https://ipapi.co/json/");
        const data = await res.json();

        if (data.latitude) {
          updateMarkerAndAddress(data.latitude, data.longitude);
          map.setCenter({ lat: data.latitude, lng: data.longitude });
          toast("🌍 IP位置情報を使用しました（精度が低い場合があります）");
        }
      } catch (e) {
        toast("❌ 位置情報を取得できませんでした。", "error");
      }
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
  );
}

// async function moveToGPS() {
//   const isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
//   const perm = await checkPermission();

//   if (perm === "denied") {
//     showToast(
//       "📵 位置情報がブロックされています。iPhone設定 → Safari → 位置情報 を許可してください。",
//       "error"
//     );
//     return;
//   }

//   if (isPhone) {
//     handleMobileGPS();
//   } else {
//     handlePCGPS();
//   }
//   // if (!navigator.geolocation) {
//   //   alert("ブラウザが位置情報をサポートしていません。");
//   //   return;
//   // }

//   // navigator.geolocation.getCurrentPosition(
//   //   (pos) => {
//   //     const lat = pos.coords.latitude;
//   //     const lng = pos.coords.longitude;

//   //     updateMarkerAndAddress(lat, lng);
//   //     map.setCenter({ lat, lng });
//   //   },
//   //   () => alert("位置情報の取得に失敗しました。")
//   // );
// }
async function moveToGPS() {
  const isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  // 1. Check permission trước khi gọi geolocation
  const perm = await checkPermission();

  if (perm === "denied") {
    toast(
      "📵 位置情報が拒否されています。iPhoneの設定 → Safari → 位置情報 を許可してください。",
      "error"
    );
    return;
  }

  // 2. Nếu Safari trả về "prompt" → phải gọi geolocation để popup hiện ra
  if (perm === "prompt") {
    console.log("Safari will show permission popup");
  }

  // 3. Chia logic PC / Mobile
  if (isPhone) {
    handleMobileGPS();
  } else {
    handlePCGPS();
  }
}

/* ======================================================
   CẬP NHẬT MARKER + LẤY ĐỊA CHỈ 
====================================================== */
function updateMarkerAndAddress(lat, lng) {
  const loc = { lat, lng };

  marker.setPosition(loc);
  map.panTo(loc);

  geocoder.geocode({ location: loc }, (results, status) => {
    if (status === "OK" && results[0]) {
      const input = getAddressInput();
      if (input) input.value = results[0].formatted_address;
    }
  });
}

// Guard: only wire up click handler if this page has the expected elements
(() => {
  const btn = document.getElementById("btnGetLocation");
  const mapEl = document.getElementById("miniMap");
  const container = document.getElementById("miniMapContainer");

  if (!btn || !mapEl || !container || !getAddressInput()) return;

  btn.onclick = () => {
    container.style.display = "block";
    if (!map) {
      setTimeout(() => {
        if (map) moveToGPS();
        else toast("地図が読み込めませんでした。", "error");
      }, 300);
    } else {
      moveToGPS();
    }
  };
})();
