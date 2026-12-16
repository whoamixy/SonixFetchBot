/* Melodia Main App controller — wires the provided design to the real backend. */
(function () {
  "use strict";

  var tg = window.Telegram && window.Telegram.WebApp;
  var el = function (s, r) { return (r || document).querySelector(s); };
  var els = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var ui = function () { return window.MelodiaUI; };

  var token = null;
  var me = null;
  var config = null;
  var inTelegram = false;

  /* ------------------------------------------------- helpers */
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmtDuration(sec) {
    if (!sec || sec <= 0) return "–";
    return Math.floor(sec / 60) + ":" + String(Math.floor(sec % 60)).padStart(2, "0");
  }
  function fmtBytes(n) {
    if (!n) return "–";
    if (n < 1048576) return Math.round(n / 1024) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }
  function fmtLimit(l) { return typeof l === "number" && l < 0 ? "Unlimited" : String(l == null ? "–" : l); }
  function titleCase(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""; }

  var toastTimer = null;
  function toast(msg, kind) {
    var t = el("#toast");
    if (!t) return;
    t.className = "toast" + (kind ? " " + kind : "");
    t.innerHTML = "<span>" + esc(msg) + "</span>";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.innerHTML = ""; }, 2600);
  }

  function haptic(kind) {
    var h = tg && tg.HapticFeedback;
    if (!h) return;
    try {
      if (kind === "light") h.impactOccurred("light");
      else h.notificationOccurred(kind || "success");
    } catch (e) { /* noop */ }
  }

  function fmtName() {
    return me && (me.name || me.username) ? (me.name || me.username) : "Guest";
  }

  function stripHtml(s) {
    return String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\{(\w+)\}/g, "");
  }

  /* ------------------------------------------------- api */
  async function api(path, opts) {
    opts = opts || {};
    var headers = {};
    if (token) headers["authorization"] = "Bearer " + token;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    var res = await fetch("/api/miniapp/" + path, {
      method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
      headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var e = new Error(data.error || ("Request failed (" + res.status + ")"));
      e.code = data.code || "error";
      e.status = res.status;
      throw e;
    }
    return data;
  }

  /* ------------------------------------------------- audio */
  var audio = document.createElement("audio");
  audio.preload = "none";
  document.body.appendChild(audio);
  var playing = false;
  audio.addEventListener("play", function () { playing = true; refreshPlayButtons(); });
  audio.addEventListener("pause", function () { playing = false; refreshPlayButtons(); });
  audio.addEventListener("ended", function () { playing = false; refreshPlayButtons(); });

  function playTrack(t) {
    if (!t || !t.playUrl) { toast("No preview available for this track", ""); return; }
    audio.src = t.playUrl;
    audio.play().then(function () { playing = true; }).catch(function () { toast("Could not start playback", "err"); });
  }
  function togglePlay() {
    if (!audio.src) return;
    if (audio.paused) audio.play().catch(function () { toast("Could not start playback", "err"); });
    else audio.pause();
  }
  function refreshPlayButtons() {
    els("[data-play-for]").forEach(function (b) {
      var isCurrent = b.getAttribute("data-play-for") === String(currentTrackId);
      b.setAttribute("aria-label", isCurrent && playing ? "Pause" : "Play");
    });
  }

  var currentTrackId = null;

  /* ------------------------------------------------- track modal */
  var modalTrack = null;
  function openTrackModal(t) {
    if (!t) return;
    modalTrack = t;
    currentTrackId = t.id;
    var genre = t.provider || "";
    var license = t.license || "not specified";
    var canRender = t.downloadable !== false;
    var html =
      '<div class="md-cover">' + (t.artworkUrl
        ? '<img src="' + esc(t.artworkUrl) + '" alt="Artwork for ' + esc(t.title) + '" loading="eager" onerror="this.style.display=\'none\'">'
        : '<svg class="i" aria-hidden="true" viewBox="0 0 24 24" style="width:42px;height:42px"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>') + '</div>' +
      '<div class="md-title">' + esc(t.title) + '</div>' +
      '<div class="md-sub">' + esc(t.artist) + (t.album ? " • " + esc(t.album) : "") + '</div>' +
      '<div class="chips">' +
        '<span class="pl">' + titleCase(genre) + '</span>' +
        '<span class="pl">' + esc(fmtDuration(t.durationSec)) + '</span>' +
        (t.sourceQuality ? '<span class="pl">' + esc(t.sourceQuality) + '</span>' : '') +
        (t.archived ? '<span class="pl lm">instant</span>' : '') +
        (t.downloadable ? '' : '<span class="pl">listen only</span>') +
      '</div>' +
      '<div class="md-sec"><span>License</span><b>' + esc(license) + '</b></div>' +
      (t.sourceUrl ? '<div style="text-align:center;margin-top:10px"><button class="md-btn" type="button" id="mdSource" style="margin:0 auto;padding:0 22px;height:42px;font-size:12px">Open source page</button></div>' : '');

    if (t.downloadable !== false && (t.qualities || []).length) {
      html += '<div class="md-qrow" role="group" aria-label="Quality">' +
        (t.qualities || []).map(function (q, i) {
          return '<button class="md-qq" type="button" data-quality="' + esc(q.value) + '" aria-pressed="' + (i === 0 ? "true" : "false") + '">' + esc(q.label) + '</button>';
        }).join("") +
      '</div>';
    }

    html += '<div class="md-btns">';
    if (t.canPlay && t.playUrl) html += '<button class="md-btn" type="button" id="mdPlay">' + (currentTrackId && playing ? "Pause" : "Play") + '</button>';
    if (t.downloadable !== false) html += '<button class="md-btn primary" type="button" id="mdDownload">Download</button>';
    if (!t.downloadable) html += '<button class="md-btn" type="button" id="mdSource2">Open source</button>';
    if (!t.canPlay && !t.sourceUrl) html += '<button class="md-btn" type="button" id="mdListen">Source page unavailable</button>';
    html += '</div>';

    var body = el("#trackModalBody");
    body.innerHTML = html;
    body.querySelectorAll("[data-quality]").forEach(function (b) {
      b.addEventListener("click", function () {
        var q = b.getAttribute("data-quality");
        body.querySelectorAll("[data-quality]").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
        b.setAttribute("aria-pressed", "true");
        b.dataset.selected = q;
        el("#mdDownload") && (el("#mdDownload").dataset.quality = q);
      });
    });

    var s = el("#mdSource");
    if (s) s.addEventListener("click", function () { openExternal(t.sourceUrl); });
    var s2 = el("#mdSource2");
    if (s2) s2.addEventListener("click", function () { openExternal(t.sourceUrl); });
    var s3 = el("#mdListen");
    if (s3) s3.addEventListener("click", function () { toast(t.license ? "License: " + t.license : "Only the source page can be opened here", ""); });

    var pl = el("#mdPlay");
    if (pl) pl.addEventListener("click", function () { togglePlay(); });

    var d = el("#mdDownload");
    if (d) d.addEventListener("click", function () { startDownload(t); });

    el("#trackModal").classList.add("open");
    refreshPlayButtons();
  }
  function closeTrackModal() {
    el("#trackModal").classList.remove("open");
    currentTrackId = null;
    playing = false;
    refreshPlayButtons();
  }

  el("#trackModalClose") && el("#trackModalClose").addEventListener("click", closeTrackModal);
  el("#trackModal") && el("#trackModal").addEventListener("click", function (e) {
    if (e.target === el("#trackModal")) closeTrackModal();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeTrackModal();
  });

  function openExternal(url) {
    if (!url) return;
    if (tg && tg.openLink) { tg.openLink(url); return; }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function startDownload(t) {
    var quality = el("#mdDownload") && el("#mdDownload").dataset.quality ? el("#mdDownload").dataset.quality : undefined;
    try {
      var j = await api("downloads", { body: { trackId: t.id, quality: quality } });
      toast("Added to your downloads", "ok");
      haptic("success");
      refreshMe();
      setTimeout(function () { closeTrackModal(); showTabUI("lib", "downloads"); }, 600);
      return j;
    } catch (e) {
      toast(e.message || "Could not start download", "err");
    }
  }

  /* ------------------------------------------------- me/config */
  async function refreshMe() {
    try { me = await api("me"); } catch (e) { /* keep previous */ }
    return me;
  }

  function planInfo() {
    if (!config || !config.plans) return null;
    return config.plans.find(function (p) { return p.key === me.plan || (me.plan !== "free" && p.key === me.plan); }) || null;
  }

  function refreshHomeUsage() {
    if (!me) return;
    var u = ui();
    if (u) u.setUsage(me.usedToday || 0, me.dailyLimit);
    if (me.plan) { /* plan tag handled in renderProfileBits */ }
    document.title = (config && config.brand && config.brand.name ? config.brand.name : "Melodia") + " — Mini App";
  }

  function refreshTrackCount() {
    els(".trackCount").forEach(function (n) { n.textContent = String(trackCountCache || 0); });
  }

  var trackCountCache = null;

  async function setPlanPills() {
    var plan = planInfo();
    var isPremium = me && me.plan !== "free" && me.plan !== "free-ish";
    var premium = isPremium || (me && me.plan !== "free");
    var maxMb = plan && plan.maxFileMb ? plan.maxFileMb + " MB max" : "";
    var pillsHtml = "";
    var tag = document.querySelectorAll(".planTag");
    tag.forEach(function (x) { x.textContent = me.planName || me.plan || "free"; });
    if (isPremium) {
      pillsHtml = '<span class="pl lm">Unlimited</span>' + (maxMb ? '<span class="pl">' + esc(maxMb) + '</span>' : '');
    } else {
      pillsHtml = '<span class="pl">' + esc(me.planName || "Free plan") + '</span>' + (maxMb ? '<span class="pl">' + esc(maxMb) + '</span>' : '');
    }
    els(".planPills").forEach(function (w) { w.innerHTML = pillsHtml; });
  }

  /* ------------------------------------------------- tabs */
  function showTabUI(t, mode) {
    var u = ui();
    if (u && u.showTab) u.showTab(t);
    if (t === "home") renderHome();
    if (t === "search") {
      if (searchState.results !== null) renderSearchResults();
      else renderSearchEmpty();
    }
    if (t === "lib") renderLibrary(mode || "downloads");
    if (t === "prem") renderPremium();
    if (t === "prof") { renderProfile(); }
  }

  /* ------------------------------------------------- home */
  function trackRowHtml(t, i, opts) {
    opts = opts || {};
    var can = t.playUrl || t.canPlay;
    return '<div class="t" role="button" tabindex="0" data-row-track="' + t.id + '">' +
      '<div class="cv">' + (t.artworkUrl
        ? '<img src="' + esc(t.artworkUrl) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:10px" onerror="this.remove()">'
        : '<svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>') + '</div>' +
      '<div class="tx"><div class="tt">' + esc(t.title) + '</div><div class="ar">' + esc(t.artist) + '</div>' +
      (opts.meta ? '<div style="display:flex;gap:6px;margin-top:6px">' + opts.meta + '</div>' : '') +
      '</div>' +
      (can ? '<button class="pb" type="button" data-play-for="' + t.id + '" aria-label="Play ' + esc(t.title) + '"><svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg></button>' : '') +
      '</div>';
  }

  var popularTracks = [];
  function skeletonRows(n) {
    var h = "";
    for (var i = 0; i < n; i++) h += '<div class="sk"><div class="cv"></div><div class="skt"><div class="line w1"></div><div class="line w2"></div></div></div>';
    return h;
  }
  async function renderHome() {
    var w = el("#popularList");
    if (!w) return;
    if (!popularTracks.length && !homeLoaded) {
      w.innerHTML = skeletonRows(3);
    }
    try {
      var home = await api("home");
      homeLoaded = true;
      popularTracks = home.popular || [];
      var rows = popularTracks.map(function (x, i) {
        var meta = '<span class="pl">' + esc(x.provider) + '</span>' + (x.archived ? '<span class="pl lm">instant</span>' : '');
        return trackRowHtml(x, i, { meta: meta });
      }).join("");
      var mine = (home.mine || []).filter(function (j) { return j.status === "queued" || j.status === "processing"; });
      w.innerHTML = rows || '<div style="padding:26px 20px;text-align:center;color:#9A9AA2;font-size:13px">No popular tracks yet. Download a track and it will appear here for everyone.</div>';
      rows = "";
      // quick "instantly available" view: recent archived
      var recent = home.recent || [];
      if (!recent.length && !popularTracks.length) {
        w.innerHTML = '<div style="padding:26px 20px;text-align:center;color:#9A9AA2;font-size:13px">No tracks yet. Search for music below.</div>';
      }
      wireTrackRows(w, home);
      return;
    } catch (e) {
      w.innerHTML = '<div style="padding:26px 20px;text-align:center;color:#9A9AA2;font-size:13px">Could not load popular tracks. (' + esc(e.message) + ')</div>';
    }
  }
  var homeLoaded = false;


  function wireTrackRows(container, data) {
    container.querySelectorAll("[data-row-track]").forEach(function (row) {
      var id = Number(row.getAttribute("data-row-track"));
      row.addEventListener("click", function (e) {
        if (e.target.closest("[data-play-for]")) return;
        var track = findTrack(id, data);
        if (track) openTrackModal(track);
      });
      row.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); var track = findTrack(id, data); if (track) openTrackModal(track); }
      });
      var pb = row.querySelector("[data-play-for]");
      if (pb) pb.addEventListener("click", function (e) {
        e.stopPropagation();
        var track = findTrack(id, data);
        if (track) { currentTrackId = track.id; playTrack(track); }
      });
    });
  }

  function findTrack(id, data) {
    if (!data) return null;
    var all = [data.popular || [], data.recent || [], data.mine || []];
    for (var i = 0; i < all.length; i++) for (var j = 0; j < (all[i] || []).length; j++) {
      var x = all[i][j];
      var tid = x && (x.id || (x.track && x.track.id));
      if (tid === id) return x.track || x;
    }
    // fallback: favorites/library
    var favs = data.items;
    if (favs) for (var k = 0; k < favs.length; k++) if (favs[k].id === id) return favs[k];
    return null;
  }

  /* ------------------------------------------------- search */
  var searchState = { loading: false, error: null, results: null, query: "" };
  var searchInput = el("#searchInput");
  var homeSearch = el("#homeSearch");

  function renderSearchEmpty(msg) {
    var panel = el("#searchPanel");
    if (!panel) return;
    panel.innerHTML = '<div class="cd" style="margin-top:28px;padding:36px 24px;text-align:center">' +
      '<div style="width:60px;height:60px;margin:0 auto;border-radius:18px;background:#1C1C1F;border:1px solid #2A2A2F;display:flex;align-items:center;justify-content:center;color:#9A9AA2">' +
      '<svg class="i" aria-hidden="true" viewBox="0 0 24 24" style="width:24px;height:24px"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg></div>' +
      '<div style="font-size:18px;font-weight:700;letter-spacing:-.02em;margin-top:18px">Find your next favourite</div>' +
      '<p class="mu" style="font-size:14px;line-height:21px;margin:8px 0 0">Search by song, artist, album or keywords.</p></div>';
  }

  function stepRows(results, query) {
    var html = '<div style="display:flex;justify-content:space-between;align-items:center;margin:16px 2px 6px"><span class="lb">Results</span><span class="pl">' + results.length + ' &middot; “' + esc(query) + '”</span></div>';
    html += '<div class="gp" id="searchList">';
    results.forEach(function (t, i) {
      var meta = [t.sourceQuality, t.provider].filter(Boolean).map(function (x) { return '<span class="pl">' + esc(x) + '</span>'; }).join("");
      html += '<div class="t step" role="button" tabindex="0" data-row-track="' + t.id + '">' +
        '<span class="n">' + (i + 1) + '</span>' +
        '<div class="cv">' + (t.artworkUrl
          ? '<img src="' + esc(t.artworkUrl) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:10px" onerror="this.remove()">'
          : '<svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>') + '</div>' +
        '<div class="tx"><div class="tt">' + esc(t.title) + '</div><div class="ar">' + esc(t.artist) + '</div>' +
        '<div style="display:flex;gap:6px;margin-top:6px">' + meta + (t.archived ? '<span class="pl lm">instant</span>' : '') + '</div></div>' +
        (t.playUrl ? '<button class="pb" type="button" data-play-for="' + t.id + '" aria-label="Play"><svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg></button>' : '') +
        '</div>';
    });
    html += '</div>';
    // album / source footer — polished footer aligned with the bot's style
    html += albumFooter(results);
    return html;
  }

  function albumFooter(results) {
    if (!results || !results.length) return "";
    var byAlbum = {};
    results.forEach(function (t) { if (t.album) (byAlbum[t.album] = byAlbum[t.album] || []).push(t); });
    var best = null, bestN = 0;
    Object.keys(byAlbum).forEach(function (k) { if (byAlbum[k].length > bestN) { bestN = byAlbum[k].length; best = k; } });
    if (best && bestN >= 2) {
      var items = byAlbum[best];
      var artist = items[0].artist;
      var sources = Array.from(new Set(items.map(function (x) { return x.provider; })));
      var dl = items.filter(function (x) { return x.downloadable; }).length;
      return '<div class="gp" style="margin-top:14px;padding:12px 14px">' +
        '<div class="lb" style="margin-bottom:4px">Album</div>' +
        '<div style="font-weight:700;font-size:16px">' + esc(best) + '</div>' +
        '<div class="mu" style="font-size:12.5px;margin-top:2px;line-height:18px">' + esc(artist) + ' \u2022 ' + items.length + ' track' + (items.length > 1 ? "s" : "") + '</div>' +
        '<div class="mo mu" style="font-size:11px;margin-top:8px;letter-spacing:.04em">' + sources.map(titleCase).join(" \u2022 ") + ' \u2022 ' + dl + '/' + items.length + ' downloadable</div>' +
        '</div>';
    }
    var sources = Array.from(new Set(results.map(function (x) { return x.provider; })));
    var dl = results.filter(function (x) { return x.downloadable; }).length;
    return '<div class="gp" style="margin-top:14px;padding:12px 14px">' +
      '<div class="lb" style="margin-bottom:4px">Summary</div>' +
      '<div class="mu" style="font-size:12.5px;line-height:18px">' + results.length + ' tracks across ' + sources.length + ' source' + (sources.length > 1 ? "s" : "") + '</div>' +
      '<div class="mo mu" style="font-size:11px;margin-top:8px;letter-spacing:.04em">' + sources.map(titleCase).join(" \u2022 ") + ' \u2022 ' + dl + '/' + results.length + ' downloadable</div>' +
      '</div>';
  }

  async function runSearch(query) {
    query = (query || "").trim();
    if (query.length < 2) return;
    searchState.loading = true;
    searchState.error = null;
    searchState.query = query;
    var panel = el("#searchPanel");
    panel.innerHTML = '<div class="cd" style="margin-top:20px;padding:36px 24px;text-align:center"><div style="font-size:18px;font-weight:700;letter-spacing:-.02em">Searching…</div><p class="mu" style="font-size:14px;margin-top:8px">Checking licensed sources.</p></div>';
    try {
      var r = await api("search?q=" + encodeURIComponent(query));
      searchState.results = r.results || [];
      searchState.loading = false;
      renderSearchResults();
    } catch (e) {
      searchState.loading = false;
      searchState.error = e.message || "Search failed";
      renderSearchError();
    }
  }

  function renderSearchResults() {
    var panel = el("#searchPanel");
    if (!panel) return;
    var results = searchState.results || [];
    if (!results.length) {
      panel.innerHTML = '<div class="cd" style="margin-top:20px;padding:36px 24px;text-align:center"><div style="font-size:18px;font-weight:700;letter-spacing:-.02em">No results</div><p class="mu" style="font-size:14px;line-height:21px;margin:8px 0 0">Nothing found for \u201C' + esc(searchState.query) + '\u201D. Try other keywords.</p></div>';
      return;
    }
    panel.innerHTML = stepRows(results, searchState.query);
    wireTrackRows(panel, { popular: results, recent: results, items: results });
  }
  function renderSearchError() {
    var panel = el("#searchPanel");
    if (!panel) return;
    panel.innerHTML = '<div class="cd" style="margin-top:20px;padding:36px 24px;text-align:center"><div style="font-size:18px;font-weight:700;letter-spacing:-.02em">Something went wrong</div><p class="mu" style="font-size:14px;line-height:21px;margin:8px 0 0">' + esc(searchState.error) + '</p></div>';
  }
  if (searchInput) {
    searchInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        runSearch(searchInput.value);
      }
    });
  }
  if (homeSearch) {
    homeSearch.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        showTabUI("search");
        var v = homeSearch.value.trim();
        if (v) { searchInput && (searchInput.value = v); runSearch(v); }
      }
    });
  }

  /* ------------------------------------------------- library */
  function renderLibraryMode(mode) {
    var heading = el("#libraryHeading");
    var count = el("#libraryCount");
    if (heading) heading.textContent = mode === "favorites" ? "Favorites" : mode === "history" ? "Recent downloads" : mode === "downloads" ? "Downloads" : "My library";
    return { heading: heading, count: count };
  }

  async function renderLibrary(mode) {
    mode = mode || "downloads";
    var w = el("#libraryList");
    if (!w) return;
    var info = renderLibraryMode(mode);
    w.innerHTML = skeletonRows(4);
    try {
      var data, items;
      if (mode === "favorites") {
        var fav = await api("favorites");
        items = fav.items || [];
        data = { items: items };
      } else if (mode === "history") {
        var s = await api("home");
        // history = recent archived tracks by archived time
        items = (s.recent || []).slice(0, 20);
        data = { items: items };
      } else {
        var jobs = await api("downloads");
        items = (jobs.items || []).map(function (j) { return { ...j, track: j.track || {} }; });
        data = { items: items.map(function (j) { return j.track; }) };
      }
      var countOf = mode === "favorites" ? items.length : (mode === "history" ? items.length : (mode === "downloads" ? items.length : items.length));
      if (info.count) info.count.textContent = countOf + (countOf === 1 ? " track" : " tracks");
      if (!items.length) {
        w.innerHTML = '<div style="padding:28px 24px;text-align:center;color:#9A9AA2;font-size:13px">' +
          (mode === "favorites" ? "No favorites yet. Tap Favorite on any track to keep it here." :
           mode === "history" ? "No recent downloads. Search for music to start." :
           "Nothing yet. Download a track and it will appear here.") + '</div>';
        return;
      }
      if (mode === "downloads") {
        // job list with cancel/send support
        w.innerHTML = items.map(function (j) {
          var t = j.track;
          var st = j.status;
          var stLabel = { queued: "Queued", processing: "Processing", done: "Done", failed: "Failed", cancelled: "Cancelled" }[st] || st;
          var stTone = { done: "lm", failed: "pl", cancelled: "pl", queued: "pl", processing: "pl" }[st] || "pl";
          return '<div class="t" role="button" tabindex="0" data-row-job="' + j.id + '" data-track-id="' + (t.id || "") + '">' +
            '<div class="cv">' + (t.artworkUrl ? '<img src="' + esc(t.artworkUrl) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:10px" onerror="this.remove()">' : '<svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>') + '</div>' +
            '<div class="tx"><div class="tt">' + esc(t.title) + '</div><div class="ar">' + esc(t.artist) + '</div>' +
            '<div style="display:flex;gap:6px;margin-top:6px"><span class="pl ' + stTone + '">' + stLabel + '</span>' + (j.progress ? '<span class="pl">' + j.progress + '%</span>' : '') + '</div></div>' +
            (["queued", "processing"].indexOf(st) >= 0 ? '<button class="md-btn" type="button" style="height:40px;padding:0 16px;font-size:12px;flex:none" data-job-cancel="' + j.id + '">Cancel</button>' : '') +
            '</div>';
        }).join("");
        // track-level play buttons for done jobs
        w.querySelectorAll("[data-row-job]").forEach(function (row) {
          var jobId = Number(row.getAttribute("data-row-job"));
          var trackId = Number(row.getAttribute("data-track-id"));
          var job = items.find(function (x) { return x.id === jobId; });
          var t = job && job.track;
          row.addEventListener("click", function (e) {
            if (e.target.closest("[data-job-cancel]")) return;
            if (t && trackId) openTrackModal(t);
          });
          var cancelBtn = row.querySelector("[data-job-cancel]");
          if (cancelBtn) cancelBtn.addEventListener("click", async function (e) {
            e.stopPropagation();
            try {
              await api("downloads/" + jobId + "/cancel", { method: "POST", body: {} });
              toast("Download cancelled", "");
              renderLibrary("downloads");
            } catch (e2) {
              toast(e2.message || "Could not cancel", "err");
            }
          });
        });
        return;
      }
      // favorites / history / library: track-style rows
      w.innerHTML = items.map(function (t) {
        var meta = '<span class="pl">' + esc(t.provider) + '</span>' + (t.archived ? '<span class="pl lm">instant</span>' : '');
        return trackRowHtml(t, 0, { meta: meta });
      }).join("");
      wireTrackRows(w, { items: items });
    } catch (e) {
      w.innerHTML = '<div style="padding:28px 24px;text-align:center;color:#9A9AA2;font-size:13px">Could not load library (' + esc(e.message) + ')</div>';
    }
  }

  /* ------------------------------------------------- premium */
  function premiumPlans() {
    if (!config || !config.plans) return [];
    return (config.plans || []).slice().sort(function (a, b) { return (a.sortOrder ?? 0) - (b.sortOrder ?? 0); });
  }

  async function renderPremium() {
    var w = el("#premiumPlans");
    var incl = el("#includedList");
    var don = el("#donateAmounts");
    var cta = el("#premiumCta");
    if (!w) return;
    if (!config) {
      w.innerHTML = '<div style="color:#9A9AA2;font-size:13px">Loading…</div>';
      return;
    }
    var plans = premiumPlans();
    var mePlan = me && me.plan;
    var premiumPlan = plans.filter(function (p) { return p.priceStars > 0; }).sort(function (a, b) { return b.priceStars - a.priceStars; })[0];
    var free = plans.find(function (p) { return p.key === "free"; }) || plans[0];

    function planCard(p, isCurrent, isPremiumKind) {
      var isFree = p.key === "free";
      var isUnlim = isFree ? false : (p.dailyLimit < 0);
      var limitLine = isFree ? fmtLimit(p.dailyLimit) + " per day" : (p.dailyLimit < 0 ? "Unlimited" : fmtLimit(p.dailyLimit) + " per day");
      return '<div class="pc' + (isCurrent ? " on" : "") + '"><span class="rd"></span>' +
        '<div style="font-weight:700;font-size:16px">' + esc(p.name) + '</div>' +
        '<div class="mu" style="font-size:12px;margin-top:4px;line-height:17px">' + esc(limitLine) + '<br>Up to ' + p.maxFileMb + ' MB' + '</div>' +
        '<div class="mo mu" style="font-size:10px;margin-top:12px;letter-spacing:.06em">' + (p.priceStars > 0 ? p.priceStars + " STARS / " + p.durationDays + " DAYS" : "FREE") + '</div>' +
        '</div>';
    }

    var htmlCards = plans.map(function (p) { return planCard(p, mePlan === p.key, p.priceStars > 0); }).join("");
    w.innerHTML = htmlCards;

    if (incl) {
      var feats = (premiumPlan && premiumPlan.features && premiumPlan.features.length)
        ? premiumPlan.features
        : (free && free.features && free.features.length ? free.features : []);
      incl.innerHTML = feats.map(function (f) {
        return '<div class="ft"><svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>' + esc(f) + '</div>';
      }).join("") || '<div class="ft"><svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>Premium features</div>';
    }

    if (don) {
      var donation = config.donation || { enabled: false, amounts: [] };
      don.innerHTML = donation.enabled
        ? donation.amounts.map(function (a) {
            return '<button class="pl" type="button" style="height:40px;font-size:12px;border-radius:12px;color:#F5F5F6;cursor:pointer" data-amount="' + a + '">' + a + '</button>';
          }).join("")
        : '<div class="mu" style="grid-column:1/-1;font-size:12px;letter-spacing:.04em">DONATIONS DISABLED</div>';
      els("#donateAmounts [data-amount]").forEach(function (b) {
        b.addEventListener("click", function () { payDonation(Number(b.getAttribute("data-amount"))); });
      });
    }

    if (cta) {
      if (mePlan && mePlan !== "free") {
        cta.innerHTML = '<span class="md-emoji" aria-hidden="true">\u{1F48E}</span> Extend Premium';
      } else if (premiumPlan) {
        cta.innerHTML = '<span class="md-emoji" aria-hidden="true">\u{1F48E}</span> Get Premium — ' + premiumPlan.priceStars + " Stars / " + premiumPlan.durationDays + " days";
      } else {
        cta.textContent = "Pick a plan above";
      }
      cta.onclick = function () {
        var target = mePlan !== "free" ? mePlanPlanKey() : planKeyOfPremium();
        if (!target) { toast("No premium plan configured", ""); return; }
        payPremium(target);
      };
    }
  }

  function mePlanPlanKey() { return me && me.plan ? me.plan : null; }
  function planKeyOfPremium() {
    var p = (config && config.plans || []).filter(function (x) { return x.priceStars > 0; });
    return p.length ? p[0].key : null;
  }

  async function payPremium(planKey) {
    if (!inTelegram) { toast("Open the app from Telegram to pay", ""); return; }
    try {
      var res = await api("invoice", { body: { kind: "premium", plan: planKey } });
      await openInvoice(res.link, function (status) {
        if (status === "paid") {
          toast("Payment received — Premium activating…", "ok");
          haptic("success");
          setTimeout(async function () { await refreshMe(); setUsageFromMe(); renderPremium(); }, 2500);
        } else if (status === "cancelled") toast("Payment cancelled", "");
        else if (status === "failed") toast("Payment failed", "err");
      });
    } catch (e) {
      toast(e.message || "Could not start payment", "err");
    }
  }

  async function payDonation(amount) {
    if (!inTelegram) { toast("Open the app from Telegram to donate", ""); return; }
    try {
      var res = await api("invoice", { body: { kind: "donation", amount: amount } });
      await openInvoice(res.link, function (status) {
        if (status === "paid") { toast("Thank you!", "ok"); haptic("success"); }
        else if (status === "cancelled") toast("Payment cancelled", "");
        else if (status === "failed") toast("Payment failed", "err");
      });
    } catch (e) {
      toast(e.message || "Could not start payment", "err");
    }
  }

  function openInvoice(link, cb) {
    return new Promise(function (resolve) {
      if (!tg || !tg.openInvoice) { cb("cancelled"); resolve(); return; }
      try { tg.openInvoice(link, function (status) { cb(status); resolve(); }); }
      catch (e) { cb("cancelled"); resolve(); }
    });
  }

  function setUsageFromMe() {
    if (!me) return;
    refreshHomeUsage();
  }

  /* ------------------------------------------------- profile */
  async function renderProfile() {
    trackCountCache = await countTracks();
    refreshTrackCount();
    await setPlanPills();
    var planTag = document.querySelectorAll(".planTag");
    planTag.forEach(function (x) { x.textContent = (me && (me.planName || me.plan)) || "free"; });
    // show donor info?
  }

  async function countTracks() {
    try {
      var jobs = await api("downloads");
      var done = (jobs.items || []).filter(function (j) { return j.status === "done"; });
      return new Set(done.map(function (j) { return j.track ? j.track.id : j.trackId; })).size;
    } catch (e) { return null; }
  }

  /* ------------------------------------------------- account modals */
  var aboutText = "";
  function aboutConfig() {
    return config || { brand: { name: "Melodia", tagline: "" }, texts: { about: "", privacy: "", terms: "" } };
  }

  function openAboutModal() {
    var cfg = aboutConfig();
    var body = el("#trackModalBody");
    var about = stripHtml(cfg.texts.about || "");
    var privacy = stripHtml(cfg.texts.privacy || "");
    var terms = stripHtml(cfg.texts.terms || "");
    body.innerHTML =
      '<div class="md-grab"></div><div style="text-align:center;padding:4px 0 14px"><div style="font-weight:700;font-size:22px;letter-spacing:-.02em">' + esc(cfg.brand.name) + '</div><div class="mu" style="margin-top:6px;font-size:14px">' + esc(cfg.brand.tagline) + '</div></div>' +
      '<div class="muted" style="line-height:1.55">' + esc(about) + '</div>' +
      '<div class="md-btns" style="margin-top:18px">' +
      '<button class="md-btn" type="button" id="mdAboutPrivacy">Privacy</button>' +
      '<button class="md-btn" type="button" id="mdAboutTerms">Terms</button></div>' +
      '<div id="mdAboutDoc" style="margin-top:14px"></div>';
    el("#trackModal").classList.add("open");
    var doc = el("#mdAboutDoc");
    el("#mdAboutPrivacy").addEventListener("click", function () {
      var updated = (config && config.privacy && config.privacy.updatedAt) || "";
      var dateLine = /^\d{4}-\d{2}-\d{2}$/.test(updated) ? '<div style="margin-top:8px;font-size:11px;color:#9A9AA2">Last updated: ' + esc(updated) + '</div>' : '';
      doc.innerHTML = '<div class="gp" style="padding:14px"><div style="font-weight:700;margin-bottom:6px">Privacy</div><div class="muted" style="line-height:1.55">' + esc(privacy).replace(/\n/g, "<br>") + '</div>' + dateLine + '</div>';
    });
    el("#mdAboutTerms").addEventListener("click", function () { doc.innerHTML = '<div class="gp" style="padding:14px"><div style="font-weight:700;margin-bottom:6px">Terms</div><div class="muted" style="line-height:1.55">' + esc(terms).replace(/\n/g, "<br>") + '</div></div>'; });
  }

  function openSupportModal() {
    var cfg = aboutConfig();
    var link = cfg.brand.supportUsername ? "https://t.me/" + cfg.brand.supportUsername.replace(/^@/, "") : (cfg.brand.supportUrl || "");
    var body = el("#trackModalBody");
    body.innerHTML =
      '<div class="md-grab"></div><div style="text-align:center;padding:4px 0 12px"><div style="font-weight:700;font-size:22px;letter-spacing:-.02em">Support</div><div class="mu" style="margin-top:6px;font-size:13px;line-height:19px">' + esc(stripHtml(cfg.texts.support || "Need help? Contact our support team.")) + '</div></div>' +
      (link ? '<button class="md-btn primary wide" type="button" id="mdSupportLink" style="margin-bottom:14px">Contact support</button>' : '') +
      '<textarea id="mdSupportMsg" rows="4" maxlength="1000" placeholder="Describe your issue…" style="width:100%;background:#17171A;border:1px solid #2B2B30;border-radius:14px;color:#F5F5F6;font-size:14px;padding:12px;outline:none;resize:vertical;font-family:inherit"></textarea>' +
      '<button class="md-btn wide" type="button" id="mdSupportSend" style="margin-top:12px">Send message</button>';
    el("#trackModal").classList.add("open");
    var linkBtn = el("#mdSupportLink");
    if (linkBtn) linkBtn.addEventListener("click", function () { openExternal(link); });
    el("#mdSupportSend").addEventListener("click", async function () {
      var ta = el("#mdSupportMsg");
      var msg = (ta && ta.value || "").trim();
      if (msg.length < 5) { toast("Please write at least 5 characters", "err"); return; }
      try {
        await api("support", { body: { message: msg } });
        toast("Message sent. Thank you!", "ok");
        ta.value = "";
        closeTrackModal();
      } catch (e) {
        toast(e.message || "Could not send", "err");
      }
    });
  }

  function openSettingsModal() {
    var cfg = aboutConfig();
    var opts = [
      { v: "original", label: "Original (best available)" },
      { v: "320", label: "MP3 320 kbps" },
      { v: "192", label: "MP3 192 kbps" },
      { v: "128", label: "MP3 128 kbps" },
    ];
    var current = me && me.quality ? me.quality : "original";
    var body = el("#trackModalBody");
    body.innerHTML =
      '<div class="md-grab"></div><div style="text-align:center;padding:4px 0 12px"><div style="font-weight:700;font-size:22px;letter-spacing:-.02em">Audio settings</div><div class="mu" style="margin-top:6px;font-size:13px">Applied to all new downloads</div></div>' +
      '<div class="gp" role="radiogroup" aria-label="Default quality" style="margin-top:8px">' +
      opts.map(function (o) {
        return '<button class="rw" type="button" role="radio" data-quality="' + o.v + '" aria-checked="' + (current === o.v) + '"><span class="tx" style="display:block;font-size:15px;font-weight:600">' + esc(o.label) + '</span>' + (current === o.v ? '<svg class="i" aria-hidden="true" viewBox="0 0 24 24" style="color:var(--md-accent, #B8D65B);width:18px;height:18px"><path d="M5 12.5l4.5 4.5L19 7"/></svg>' : '') + '</button>';
      }).join("") +
      '</div>' +
      '<div class="md-sec" style="display:flex;justify-content:space-between;align-items:center"><span style="line-height:1.35"><b style="font-weight:600;color:#F5F5F6">Donor recognition</b><br><span style="font-size:12px">Show my name on the donor wall</span></span><input type="checkbox" id="mdDonor" ' + (me && me.showDonor ? "checked" : "") + ' style="width:22px;height:22px;accent-color:var(--md-accent, #B8D65B)"></div>' +
      '<p class="mu" style="font-size:11.5px;margin-top:12px;line-height:1.45">' + (cfg.ffmpeg ? "Conversion only goes down, never up." : "This server has no ffmpeg, so all downloads are delivered in their original format.") + '</p>';
    el("#trackModal").classList.add("open");
    body.querySelectorAll("[data-quality]").forEach(function (b) {
      b.addEventListener("click", async function () {
        var q = b.getAttribute("data-quality");
        try {
          var res = await api("me", { method: "PATCH", body: { quality: q } });
          me = res; trackCountCache = null;
          refreshHomeUsage(); setPlanPills();
          els("#trackModalBody [data-quality]").forEach(function (x) {
            x.setAttribute("aria-checked", String(x.getAttribute("data-quality") === q));
            var chk = x.querySelector("svg[viewBox]");
            if (x.getAttribute("data-quality") === q) {
              if (!chk) x.insertAdjacentHTML("beforeend", '<svg class="i" aria-hidden="true" viewBox="0 0 24 24" style="color:var(--md-accent, #B8D65B);width:18px;height:18px"><path d="M5 12.5l4.5 4.5L19 7"/></svg>');
            } else if (chk) { chk.remove(); }
          });
          toast("Quality saved", "ok");
        } catch (e) {
          toast(e.message || "Could not save", "err");
        }
      });
    });
    var donor = el("#mdDonor");
    if (donor) donor.addEventListener("change", async function () {
      try {
        var res = await api("me", { method: "PATCH", body: { showDonor: !!donor.checked } });
        me = res;
        toast("Saved", "ok");
      } catch (e) {
        toast(e.message || "Could not save", "err");
      }
    });
  }

  /* ------------------------------------------------- wiring */
  function wireTbButtons() {
    els(".tb button").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var t = b.getAttribute("data-tab");
        if (t) showTabUI(t);
      });
    });
  }

  function wireAccountRows() {
    els("[data-action='prem']").forEach(function (b) {
      b.addEventListener("click", function () { showTabUI("prem"); });
    });
    els("[data-action='favorites']").forEach(function (b) {
      b.addEventListener("click", function () { showTabUI("lib", "favorites"); });
    });
    els("[data-action='history']").forEach(function (b) {
      b.addEventListener("click", function () { showTabUI("lib", "history"); });
    });
    els("[data-action='downloads']").forEach(function (b) {
      b.addEventListener("click", function () { showTabUI("lib", "downloads"); });
    });
    els("[data-action='settings']").forEach(function (b) {
      b.addEventListener("click", function () { openSettingsModal(); });
    });
    els("[data-action='support']").forEach(function (b) {
      b.addEventListener("click", function () { openSupportModal(); });
    });
    els("[data-action='about']").forEach(function (b) {
      b.addEventListener("click", function () { openAboutModal(); });
    });
  }

  function resetAndRender() {
    document.title = (config && config.brand && config.brand.name ? config.brand.name : "Melodia") + " — Mini App";
    refreshHomeUsage();
    setPlanPills();
    refreshTrackCount();
    renderHome();
  }

  /* ------------------------------------------------- branding + banner */
  function applyAccent(hex) {
    var clean = /^#[0-9a-fA-F]{6}$/.test(String(hex || "")) ? String(hex) : null;
    if (clean) document.documentElement.style.setProperty("--md-accent", clean);
    return clean || "#B8D65B";
  }

  function renderBanner() {
    var b = el("#mdBanner");
    if (!b) return;
    var cfg = config || {};
    var msg = "", kind = "";
    if (cfg.maintenance) { msg = "Scheduled maintenance — please try again in a moment."; kind = ""; }
    else if (cfg.announcement && cfg.announcement.enabled && String(cfg.announcement.text || "").trim()) {
      msg = String(cfg.announcement.text).trim(); kind = "announce";
    }
    if (!msg) { b.className = "md-banner"; b.textContent = ""; return; }
    b.className = "md-banner show" + (kind ? " " + kind : "");
    b.textContent = msg; // text only - announcement/maintenance is plain, never raw HTML
  }

  /* ------------------------------------------------- boot */
  async function boot() {
    var tg = window.Telegram && window.Telegram.WebApp;
    inTelegram = !!(tg && tg.initData);
    try {
      var cfg = await api("config");
      config = cfg;
      applyAccent(cfg.brand && cfg.brand.accent);
      document.title = (cfg.brand && cfg.brand.name ? cfg.brand.name : "Melodia") + " — Mini App";
    } catch (e) { /* continue even if config fails */ config = config || { brand: { name: "Melodia", tagline: "" }, donation: { enabled: false, amounts: [] }, texts: {}, plans: [], maintenance: false }; }
    renderBanner();

    // auth
    var mode = inTelegram ? "telegram" : "guest";
    var payload = inTelegram ? { initData: tg.initData } : { guestToken: localStorage.getItem("md_guest") || undefined };
    try {
      var auth = await api("auth", { body: payload });
      token = auth.token;
      me = auth.user;
      if (auth.mode === "guest") localStorage.setItem("md_guest", auth.token);
    } catch (e) {
      var msg = (tg && inTelegram) ? (e && e.message ? e.message : "Could not sign in. Please open the app from the Telegram bot.") : (e && e.message ? e.message : "Could not start the app.");
      renderError(msg);
      return;
    }

    // usage + identity
    var u = ui();
    if (u) {
      u.setUser({ first_name: me && me.name, username: me && me.username });
      refreshHomeUsage();
    }
    setPlanPills();

    // full home render
    wireTbButtons();
    wireAccountRows();
    renderHome();
    renderPremium();
    refreshTrackCount();
  }

  function renderError(msg) {
    var panel = el("#popularList") || el("#searchPanel");
    if (panel) panel.innerHTML = '<div class="cd" style="padding:36px 24px;text-align:center"><div style="font-size:18px;font-weight:700">Unavailable</div><p class="mu" style="font-size:14px;line-height:21px;margin:8px 0 0">' + esc(msg) + '</p></div>';
    document.getElementById("popularList") && (document.getElementById("popularList").parentNode.style.display = "block");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
