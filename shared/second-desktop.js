/**
 * 共用第二桌面模組（海報輪播 / iframe / 內建宣傳卡 / 5彩種頂部輪播條 / 護屏像素微移與離峰調暗）
 * 供所有主題共用，統一讀取根目錄 config.json 與 posters.json。
 */
(function (global) {
  "use strict";

  const CAROUSEL_ORDER = ["power", "lotto", "star3", "star4", "daily539"];
  const SHIFT_PATTERN = [[0, 0], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  const state = {
    initialized: false,
    basePath: "../../",
    trackId: "desktop-track",
    containerId: "second-desktop",
    shiftTargetId: "stage-canvas",
    toggleBtnId: "btn-toggle-sd",
    indicatorId: "sd-indicator",
    inSecond: false,
    manualSecond: false,
    stateChangedAt: Date.now(),
    latestLottery: null,
    config: {
      pixel_shift: { enabled: true, interval_sec: 300, offset_px: 3 },
      dimming: { enabled: true, off_peak_brightness: 0.9, peak_start: "19:30", peak_end: "22:30" },
      second_desktop: {
        enabled: true,
        mode: "auto",
        board_duration_sec: 600,
        stay_duration_sec: 48,
        poster_interval_sec: 8,
        auto_full_cycle: true,
        pause_start: "20:30",
        pause_end: "22:10",
        iframe_url: "",
        promo_title: "今日頭獎與開獎提醒",
        promo_subtitle: "歡迎至櫃檯選購，祝您中大獎！"
      }
    },
    posters: [],
    postersVer: "",
    posterIdx: 0,
    posterLayer: "a",
    currentPosterShown: -1,
    currentIframeUrl: "",
    lastPosterAt: 0,
    lastPostersFetchAt: 0,
    lastConfigFetchAt: 0,
    lastShiftAt: 0,
    lastDimCheckAt: 0,
    shiftIdx: 0,
    carouselIdx: 0,
    carouselIntervalSec: 8,
    carouselTimer: null,
    countdownTimer: null,
    tickTimer: null
  };

  function getTaipeiNow() {
    const now = new Date();
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    return new Date(utcMs + 8 * 3600000);
  }

  function parseHHMM(s, fallbackMin) {
    const m = String(s || "").trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return fallbackMin;
    const h = Math.max(0, Math.min(23, Number(m[1])));
    const mm = Math.max(0, Math.min(59, Number(m[2])));
    return h * 60 + mm;
  }

  function isInTimeWindow(nowMin, startStr, endStr) {
    const s = parseHHMM(startStr, 0);
    const e = parseHHMM(endStr, 0);
    if (s === e) return false;
    return s < e ? (nowMin >= s && nowMin < e) : (nowMin >= s || nowMin < e);
  }

  function fmtMD(d) {
    if (!d) return "--/--";
    const p = String(d).split("-");
    return p.length === 3 ? (p[1] + "/" + p[2]) : String(d);
  }

  function pad2(v) {
    return String(v == null ? "--" : v).padStart(2, "0");
  }

  function formatJackpotText(jp) {
    if (!jp) return "-";
    const b = Number(String(jp.billions || "0").replace(/\D/g, "")) || 0;
    const tStr = String(jp.tail || "0").replace(/\D/g, "").padStart(8, "0");
    const wan = Math.floor(Number(tStr) / 10000);
    if (b > 0 && wan > 0) return b + " 億 " + wan.toLocaleString("zh-Hant") + " 萬";
    if (b > 0) return b + " 億元";
    if (wan > 0) return wan.toLocaleString("zh-Hant") + " 萬元";
    return "-";
  }

  function ensureMarkup() {
    const container = document.getElementById(state.containerId);
    if (!container) return;
    container.innerHTML = [
      '<iframe class="sd-iframe" id="sd-iframe" title="第二桌面自訂網頁" sandbox="allow-scripts allow-same-origin allow-popups"></iframe>',
      '<div class="sd-poster-wrap" id="sd-poster-wrap">',
      '  <div class="sd-poster-bg" id="sd-poster-bg" aria-hidden="true"></div>',
      '  <img class="sd-poster-img" id="sd-poster-img-a" alt="宣傳海報" />',
      '  <img class="sd-poster-img" id="sd-poster-img-b" alt="宣傳海報" />',
      '  <div class="sd-poster-dots" id="sd-poster-dots" aria-hidden="true"></div>',
      '</div>',
      '<div class="sd-promo" id="sd-promo">',
      '  <div class="sd-promo-top">',
      '    <div>',
      '      <div class="sd-date" id="sd-date">-</div>',
      '      <div class="sd-promo-title" id="sd-promo-title">今日頭獎與開獎提醒</div>',
      '    </div>',
      '    <div class="sd-clock" id="sd-clock">--:--</div>',
      '  </div>',
      '  <div class="sd-jp-grid">',
      '    <div class="sd-jp-card">',
      '      <div class="sd-jp-label">威力彩 頭獎預估</div>',
      '      <div class="sd-jp-amount" id="sd-jp-power">-</div>',
      '    </div>',
      '    <div class="sd-jp-card">',
      '      <div class="sd-jp-label">大樂透 頭獎預估</div>',
      '      <div class="sd-jp-amount" id="sd-jp-lotto">-</div>',
      '    </div>',
      '  </div>',
      '  <div class="sd-promo-footer">',
      '    <span id="sd-promo-subtitle">歡迎至櫃檯選購，祝您中大獎！</span>',
      '    <div class="sd-games-badges" id="sd-games-badges"></div>',
      '  </div>',
      '</div>',
      '<div class="top-hud-bar" id="top-hud-bar">',
      '  <div class="carousel-widget" id="carousel-widget" aria-label="最新一期開獎輪播">',
      '    <div class="carousel-tabs" id="carousel-tabs">',
      '      <button type="button" class="carousel-tab active" data-game="power">威力彩</button>',
      '      <button type="button" class="carousel-tab" data-game="lotto">大樂透</button>',
      '      <button type="button" class="carousel-tab" data-game="star3">3星彩</button>',
      '      <button type="button" class="carousel-tab" data-game="star4">4星彩</button>',
      '      <button type="button" class="carousel-tab" data-game="daily539">今彩539</button>',
      '    </div>',
      '    <div class="carousel-body" id="carousel-body">',
      '      <span class="carousel-meta" id="carousel-meta">載入中...</span>',
      '      <div class="carousel-balls" id="carousel-balls"></div>',
      '    </div>',
      '  </div>',
      '</div>',
      '<div class="sd-countdown-wrap" id="sd-countdown-wrap" aria-live="off">',
      '  <div class="sd-countdown-pill" id="sd-countdown-label">準備返回開獎看板...</div>',
      '  <div class="sd-countdown-track"><div class="sd-countdown-bar" id="sd-countdown-bar"></div></div>',
      '</div>'
    ].join("\n");

    if (!document.getElementById(state.indicatorId)) {
      const ind = document.createElement("div");
      ind.className = "sd-indicator";
      ind.id = state.indicatorId;
      document.body.appendChild(ind);
    }

    container.querySelectorAll(".carousel-tab").forEach(function (btn, idx) {
      btn.addEventListener("click", function () {
        state.carouselIdx = idx;
        renderCarousel(btn.dataset.game);
        restartCarouselTimer();
      });
    });
  }

  function resolveUrl(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (/^(https?:|data:|\/|\.\.\/)/i.test(s)) return s;
    return state.basePath + s.replace(/^\.\//, "");
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    const raw = cfg.screen_protect || {};
    if (raw.pixel_shift) state.config.pixel_shift = Object.assign({}, state.config.pixel_shift, raw.pixel_shift);
    if (raw.dimming) state.config.dimming = Object.assign({}, state.config.dimming, raw.dimming);
    if (raw.second_desktop) state.config.second_desktop = Object.assign({}, state.config.second_desktop, raw.second_desktop);
    if (cfg.carousel && Number(cfg.carousel.interval_sec) >= 2) {
      state.carouselIntervalSec = Number(cfg.carousel.interval_sec);
      restartCarouselTimer();
    }
    applyOffPeakDimming();
    if (state.inSecond) renderSecondDesktopContent();
  }

  async function fetchConfigIfNeeded(nowMs, force) {
    if (!force && state.lastConfigFetchAt && (nowMs - state.lastConfigFetchAt) < 60000) return;
    state.lastConfigFetchAt = nowMs;
    try {
      const res = await fetch(state.basePath + "config.json?t=" + nowMs, { cache: "no-store" });
      if (!res.ok) return;
      applyConfig(await res.json());
    } catch (_) {}
  }

  async function fetchPostersIfNeeded(nowMs, force) {
    if (!force && state.lastPostersFetchAt && (nowMs - state.lastPostersFetchAt) < 60000) return;
    state.lastPostersFetchAt = nowMs;
    try {
      const res = await fetch(state.basePath + "posters.json?t=" + nowMs, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data && Array.isArray(data.posters)) {
        const nextList = data.posters.map(resolveUrl).filter(Boolean);
        const nextVer = data.updated_at || "";
        const changed = nextVer !== state.postersVer || JSON.stringify(nextList) !== JSON.stringify(state.posters);
        state.posters = nextList;
        state.postersVer = nextVer;
        if (changed) {
          state.posters.forEach(function (u) {
            const im = new Image();
            im.src = state.postersVer ? (u + "?v=" + encodeURIComponent(state.postersVer)) : u;
          });
          if (state.inSecond) {
            state.currentPosterShown = -1;
            renderSecondDesktopContent();
          }
        }
      }
    } catch (_) {}
  }

  function applyPixelShift(nowMs) {
    const el = document.getElementById(state.shiftTargetId);
    if (!el) return;
    const ps = state.config.pixel_shift || {};
    if (!ps.enabled) {
      el.style.marginLeft = "0px";
      el.style.marginTop = "0px";
      return;
    }
    const intervalMs = Math.max(30, Number(ps.interval_sec) || 300) * 1000;
    if (state.lastShiftAt && (nowMs - state.lastShiftAt) < intervalMs) return;
    state.lastShiftAt = nowMs;
    const offset = Math.max(1, Math.min(8, Number(ps.offset_px) || 3));
    const pt = SHIFT_PATTERN[state.shiftIdx % SHIFT_PATTERN.length];
    state.shiftIdx += 1;
    el.style.marginLeft = (pt[0] * offset) + "px";
    el.style.marginTop = (pt[1] * offset) + "px";
  }

  function applyOffPeakDimming() {
    const track = document.getElementById(state.trackId);
    if (!track) return;
    const dm = state.config.dimming || {};
    if (!dm.enabled) {
      track.style.filter = "brightness(1)";
      return;
    }
    const tw = getTaipeiNow();
    const nowMin = tw.getHours() * 60 + tw.getMinutes();
    const inPeak = isInTimeWindow(nowMin, dm.peak_start || "19:30", dm.peak_end || "22:30");
    const b = inPeak ? 1 : Math.max(0.75, Math.min(1, Number(dm.off_peak_brightness) || 0.9));
    track.style.filter = "brightness(" + b.toFixed(2) + ")";
  }

  function resolveMode() {
    const sd = state.config.second_desktop || {};
    const mode = String(sd.mode || "auto");
    const rawUrl = String(sd.iframe_url || "").trim();
    const validUrl = /^https?:\/\//i.test(rawUrl);
    if (mode === "iframe" && validUrl) return "iframe";
    if (mode === "posters" && state.posters.length) return "posters";
    if (mode === "promo_card") return "promo_card";
    if (validUrl) return "iframe";
    if (state.posters.length) return "posters";
    return "promo_card";
  }

  function getEffectiveStayMs() {
    const sd = state.config.second_desktop || {};
    const pInt = Math.max(4, Number(sd.poster_interval_sec) || 8);
    if (sd.auto_full_cycle && resolveMode() === "posters" && state.posters.length) {
      return Math.max(10, state.posters.length * pInt) * 1000;
    }
    return Math.max(10, Number(sd.stay_duration_sec) || 48) * 1000;
  }

  function renderPosterDots(activeIdx) {
    const dotsEl = document.getElementById("sd-poster-dots");
    if (!dotsEl) return;
    if (state.posters.length <= 1) {
      dotsEl.style.display = "none";
      return;
    }
    dotsEl.style.display = "flex";
    dotsEl.innerHTML = state.posters.map(function (_, i) {
      return '<span class="sd-poster-dot' + (i === activeIdx ? " active" : "") + '"></span>';
    }).join("");
  }

  function showPosterSlide(idx) {
    const bgEl = document.getElementById("sd-poster-bg");
    const imgA = document.getElementById("sd-poster-img-a");
    const imgB = document.getElementById("sd-poster-img-b");
    if (!imgA || !imgB || !state.posters.length) return;
    const safeIdx = ((idx % state.posters.length) + state.posters.length) % state.posters.length;
    const rawUrl = state.posters[safeIdx];
    const url = state.postersVer ? (rawUrl + "?v=" + encodeURIComponent(state.postersVer)) : rawUrl;
    const nextLayer = state.posterLayer === "a" ? imgB : imgA;
    const curLayer = state.posterLayer === "a" ? imgA : imgB;
    const activate = function () {
      nextLayer.classList.add("active");
      curLayer.classList.remove("active");
      if (bgEl) bgEl.style.backgroundImage = 'url("' + url + '")';
    };
    nextLayer.onload = activate;
    nextLayer.src = url;
    if (nextLayer.complete) activate();
    state.posterLayer = state.posterLayer === "a" ? "b" : "a";
    state.currentPosterShown = safeIdx;
    renderPosterDots(safeIdx);
  }

  function renderPromoCard() {
    const tw = getTaipeiNow();
    const dEl = document.getElementById("sd-date");
    const cEl = document.getElementById("sd-clock");
    const tEl = document.getElementById("sd-promo-title");
    const sEl = document.getElementById("sd-promo-subtitle");
    const pEl = document.getElementById("sd-jp-power");
    const lEl = document.getElementById("sd-jp-lotto");
    const bEl = document.getElementById("sd-games-badges");
    const sd = state.config.second_desktop || {};
    const wk = ["日", "一", "二", "三", "四", "五", "六"][tw.getDay()];
    if (dEl) dEl.textContent = tw.getFullYear() + "-" + pad2(tw.getMonth() + 1) + "-" + pad2(tw.getDate()) + "（週" + wk + "）";
    if (cEl) cEl.textContent = pad2(tw.getHours()) + ":" + pad2(tw.getMinutes());
    if (tEl) tEl.textContent = sd.promo_title || "今日頭獎與開獎提醒";
    if (sEl) sEl.textContent = sd.promo_subtitle || "歡迎至櫃檯選購，祝您中大獎！";
    const jp = (state.latestLottery && state.latestLottery.jackpots) || {};
    if (pEl) pEl.textContent = formatJackpotText(jp.power);
    if (lEl) lEl.textContent = formatJackpotText(jp.lotto);
    if (bEl) {
      const day = tw.getDay();
      const games = [];
      if (day === 1 || day === 4) games.push("威力彩");
      if (day === 2 || day === 5) games.push("大樂透");
      if (day >= 1 && day <= 6) { games.push("今彩539"); games.push("3/4星彩"); }
      bEl.innerHTML = games.length
        ? games.map(function (g) { return '<span class="sd-game-pill">今日開獎：' + g + "</span>"; }).join("")
        : '<span class="sd-game-pill">週日休市</span>';
    }
  }

  function renderCarousel(game) {
    const dr = (state.latestLottery && (state.latestLottery.draws || state.latestLottery)) || {};
    const d = dr[game];
    document.querySelectorAll("#carousel-tabs .carousel-tab").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.game === game);
    });
    const meta = document.getElementById("carousel-meta");
    const balls = document.getElementById("carousel-balls");
    if (!meta || !balls) return;
    if (!d) {
      meta.textContent = "尚無資料";
      balls.innerHTML = "";
      return;
    }
    meta.textContent = "第 " + d.period + " 期 (" + fmtMD(d.date) + ")";
    const nums = d.numbers_sort || d.numbers || [];
    let html = nums.map(function (n) {
      return '<span class="c-ball ' + game + '">' + (game === "star3" || game === "star4" ? n : pad2(n)) + "</span>";
    }).join("");
    if (d.special !== undefined && d.special !== null && d.special !== "") {
      html += '<span class="c-ball special">' + pad2(d.special) + "</span>";
    }
    balls.innerHTML = html;
  }

  function restartCarouselTimer() {
    if (state.carouselTimer) clearInterval(state.carouselTimer);
    state.carouselTimer = setInterval(function () {
      state.carouselIdx = (state.carouselIdx + 1) % CAROUSEL_ORDER.length;
      renderCarousel(CAROUSEL_ORDER[state.carouselIdx]);
    }, Math.max(2, state.carouselIntervalSec) * 1000);
  }

  function renderSecondDesktopContent() {
    const iframeEl = document.getElementById("sd-iframe");
    const posterWrap = document.getElementById("sd-poster-wrap");
    const promoEl = document.getElementById("sd-promo");
    if (!iframeEl || !posterWrap || !promoEl) return;
    const sd = state.config.second_desktop || {};
    const activeMode = resolveMode();
    iframeEl.style.display = activeMode === "iframe" ? "block" : "none";
    posterWrap.style.display = activeMode === "posters" ? "flex" : "none";
    promoEl.style.display = activeMode === "promo_card" ? "flex" : "none";

    if (activeMode === "iframe") {
      const url = String(sd.iframe_url || "").trim();
      if (state.currentIframeUrl !== url) {
        state.currentIframeUrl = url;
        iframeEl.src = url;
      }
      return;
    }
    if (activeMode === "posters") {
      const nowMs = Date.now();
      const pIntMs = Math.max(4, Number(sd.poster_interval_sec) || 8) * 1000;
      if (!state.lastPosterAt || (nowMs - state.lastPosterAt) >= pIntMs) {
        state.lastPosterAt = nowMs;
        showPosterSlide(state.posterIdx);
        state.posterIdx = (state.posterIdx + 1) % state.posters.length;
      } else if (state.currentPosterShown < 0) {
        showPosterSlide(0);
      }
      return;
    }
    renderPromoCard();
  }

  function startCountdownBar() {
    const bar = document.getElementById("sd-countdown-bar");
    const lbl = document.getElementById("sd-countdown-label");
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
    if (!bar || !lbl) return;
    const updatePosterLabel = function (prefix) {
      const mode = resolveMode();
      if (state.posters.length && mode === "posters") {
        return prefix + " · " + ((state.currentPosterShown >= 0 ? state.currentPosterShown : 0) + 1) + " / " + state.posters.length;
      }
      return prefix;
    };
    if (state.manualSecond) {
      bar.style.transition = "none";
      bar.style.width = "100%";
      bar.classList.add("is-paused");
      lbl.textContent = updatePosterLabel("手動預覽模式") + "（點擊下方返回主看板）";
      state.countdownTimer = setInterval(function () {
        if (!state.inSecond || !state.manualSecond) {
          clearInterval(state.countdownTimer);
          state.countdownTimer = null;
          return;
        }
        lbl.textContent = updatePosterLabel("手動預覽模式") + "（點擊下方返回主看板）";
      }, 1000);
      return;
    }
    const stayMs = getEffectiveStayMs();
    bar.classList.remove("is-paused");
    bar.style.transition = "none";
    bar.style.width = "0%";
    void bar.offsetWidth;
    bar.style.transition = "width " + (stayMs / 1000).toFixed(2) + "s linear";
    bar.style.width = "100%";
    const totalSec = Math.round(stayMs / 1000);
    const updateLbl = function () {
      const elapsed = Date.now() - state.stateChangedAt;
      const elapsedSec = Math.min(totalSec, Math.max(0, Math.floor(elapsed / 1000)));
      lbl.textContent = updatePosterLabel("已播放 " + elapsedSec + " / " + totalSec + " 秒");
    };
    updateLbl();
    state.countdownTimer = setInterval(function () {
      if (!state.inSecond || state.manualSecond) {
        clearInterval(state.countdownTimer);
        state.countdownTimer = null;
        return;
      }
      updateLbl();
    }, 1000);
  }

  function setVisible(show, isManual) {
    const track = document.getElementById(state.trackId);
    const btn = document.getElementById(state.toggleBtnId);
    const ind = document.getElementById(state.indicatorId);
    state.inSecond = Boolean(show);
    state.manualSecond = Boolean(show && isManual);
    state.stateChangedAt = Date.now();
    if (track) track.classList.toggle("show-secondary", state.inSecond);
    if (btn) btn.textContent = state.inSecond ? "返回主看板" : "第二桌面";
    if (ind) {
      if (state.inSecond) {
        ind.textContent = state.manualSecond ? "第二桌面預覽中（點工具列返回）" : "第二桌面宣傳輪播中";
        ind.classList.add("show");
      } else {
        ind.classList.remove("show");
      }
    }
    if (state.inSecond) {
      if (state.config.second_desktop && state.config.second_desktop.auto_full_cycle && !state.manualSecond) {
        state.posterIdx = 0;
        state.lastPosterAt = 0;
      }
      renderSecondDesktopContent();
      startCountdownBar();
    } else if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
  }

  function tick() {
    const nowMs = Date.now();
    applyPixelShift(nowMs);
    if (!state.lastDimCheckAt || (nowMs - state.lastDimCheckAt) >= 30000) {
      state.lastDimCheckAt = nowMs;
      applyOffPeakDimming();
    }
    fetchConfigIfNeeded(nowMs, false);
    fetchPostersIfNeeded(nowMs, false);
    if (state.inSecond) renderSecondDesktopContent();
    const sd = state.config.second_desktop || {};
    if (!sd.enabled || state.manualSecond) return;
    const tw = getTaipeiNow();
    const nowMin = tw.getHours() * 60 + tw.getMinutes();
    if (isInTimeWindow(nowMin, sd.pause_start || "20:30", sd.pause_end || "22:10")) {
      if (state.inSecond) setVisible(false, false);
      return;
    }
    const boardMs = Math.max(60, Number(sd.board_duration_sec) || 600) * 1000;
    const stayMs = getEffectiveStayMs();
    const elapsed = nowMs - state.stateChangedAt;
    if (!state.inSecond && elapsed >= boardMs) {
      setVisible(true, false);
    } else if (state.inSecond && elapsed >= stayMs) {
      setVisible(false, false);
    }
  }

  function init(options) {
    const opts = options || {};
    if (opts.basePath) state.basePath = opts.basePath;
    if (opts.trackId) state.trackId = opts.trackId;
    if (opts.containerId) state.containerId = opts.containerId;
    if (opts.shiftTargetId) state.shiftTargetId = opts.shiftTargetId;
    if (opts.toggleBtnId) state.toggleBtnId = opts.toggleBtnId;
    if (opts.indicatorId) state.indicatorId = opts.indicatorId;
    if (opts.config) applyConfig(opts.config);
    if (opts.data) state.latestLottery = opts.data;

    ensureMarkup();
    renderCarousel(CAROUSEL_ORDER[state.carouselIdx] || "power");
    restartCarouselTimer();
    const nowMs = Date.now();
    fetchConfigIfNeeded(nowMs, true);
    fetchPostersIfNeeded(nowMs, true);
    if (!state.tickTimer) {
      tick();
      state.tickTimer = setInterval(tick, 1000);
    }
    state.initialized = true;
  }

  function setData(lotteryData) {
    state.latestLottery = lotteryData || {};
    renderCarousel(CAROUSEL_ORDER[state.carouselIdx] || "power");
    if (state.inSecond && resolveMode() === "promo_card") {
      renderPromoCard();
    }
  }

  global.SharedSecondDesktop = {
    init: init,
    setData: setData,
    setConfig: applyConfig,
    setVisible: setVisible,
    togglePreview: function () { setVisible(!state.inSecond, !state.inSecond); },
    isVisible: function () { return state.inSecond; },
    refreshConfig: function () { return fetchConfigIfNeeded(Date.now(), true); },
    refreshPosters: function () { return fetchPostersIfNeeded(Date.now(), true); }
  };
})(window);
