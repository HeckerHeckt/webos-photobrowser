(function () {
  "use strict";

  var BASE = "http://127.0.0.1:9876";
  var APP_ID = "io.github.photobrowser";
  var TIFF_EXTS = { ".tif": true, ".tiff": true };
  var JPEG_EXTS = { ".jpg": true, ".jpeg": true, ".jfif": true, ".pjpeg": true };
  var PNG_EXTS = { ".png": true, ".apng": true };
  var ANIMATED_EXTS = { ".gif": true, ".webp": true, ".apng": true };
  var MAX_PIXELS = 120000000;

  var THUMB_SIZES = [
    { w: 150, h: 125, label: "Klein" },
    { w: 220, h: 170, label: "Mittel" },
    { w: 330, h: 250, label: "Groß" }
  ];
  var SORT_MODES = [
    { sort: "name", order: "asc", label: "Name A–Z" },
    { sort: "name", order: "desc", label: "Name Z–A" },
    { sort: "date", order: "desc", label: "Neueste zuerst" },
    { sort: "date", order: "asc", label: "Älteste zuerst" },
    { sort: "size", order: "desc", label: "Größe ↓" },
    { sort: "size", order: "asc", label: "Größe ↑" }
  ];
  var FIT_MODES = [
    { mode: "contain", label: "Ganzes Bild" },
    { mode: "cover", label: "Bildschirm füllen" }
  ];
  var SHARPEN_MODES = [
    { value: true, label: "An" },
    { value: false, label: "Aus" }
  ];

  var grid = document.getElementById("grid");
  var crumb = document.getElementById("crumb");
  var empty = document.getElementById("empty");
  var viewer = document.getElementById("viewer");
  var viewerImg = document.getElementById("viewer-img");
  var viewerVideo = document.getElementById("viewer-video");
  var viewerCanvas = document.getElementById("viewer-canvas");
  var viewerLabel = document.getElementById("viewer-label");
  var settingsBox = document.getElementById("settings");
  var decodeStatus = document.getElementById("decode-status");
  var decodeStatusText = document.getElementById("decode-status-text");
  var mediaError = document.getElementById("media-error");
  var mediaErrorText = document.getElementById("media-error-text");
  var statusBox = document.getElementById("status");
  var statusText = document.getElementById("status-text");
  var statusSub = document.getElementById("status-sub");

  var currentPath = null;
  var parentPath = null;
  var rootItems = null;
  var items = [];
  var mediaItems = [];
  var focusIndex = 0;
  var viewerOpen = false;
  var settingsOpen = false;
  var settingsIndex = 0;
  var mediaIndex = -1;
  var currentMediaItem = null;
  var fallbackTried = false;
  var thumbObserver = null;
  var sortBeforeSettings = null;

  var settings = loadSettings();

  function loadSettings() {
    var defaults = { thumb: 1, sort: 0, fit: 0, sharpen: 0 };
    try {
      var saved = JSON.parse(localStorage.getItem("photobrowser.settings") || "null");
      if (saved) {
        for (var key in defaults) {
          if (typeof saved[key] === "number") { defaults[key] = saved[key]; }
        }
      }
    } catch (ignored) {}
    return defaults;
  }

  function saveSettings() {
    try {
      localStorage.setItem("photobrowser.settings", JSON.stringify(settings));
    } catch (ignored) {}
  }

  function applyThumbSize() {
    var size = THUMB_SIZES[settings.thumb] || THUMB_SIZES[1];
    grid.style.setProperty("--tile-w", size.w + "px");
    grid.style.setProperty("--tile-h", size.h + "px");
  }

  function applyFitMode() {
    var fit = FIT_MODES[settings.fit] || FIT_MODES[0];
    viewer.classList.remove("fit-contain", "fit-cover");
    viewer.classList.add("fit-" + fit.mode);
  }

  function sharpenEnabled() {
    return (SHARPEN_MODES[settings.sharpen] || SHARPEN_MODES[0]).value;
  }

  function lunaCall(uri, params, callback) {
    if (typeof PalmServiceBridge !== "undefined") {
      var bridge = new PalmServiceBridge();
      bridge.onservicecallback = function (msg) {
        var data = {};
        try { data = JSON.parse(msg); } catch (ignored) {}
        if (callback) { callback(data); }
      };
      bridge.call(uri, JSON.stringify(params || {}));
      return;
    }
    if (window.webOS && webOS.service && webOS.service.request) {
      webOS.service.request(uri, {
        method: uri.split("/").pop(),
        parameters: params || {},
        onSuccess: function (data) { if (callback) { callback(data); } },
        onFailure: function (err) { if (callback) { callback({ error: err }); } }
      });
      return;
    }
    if (callback) { callback({ error: "kein Luna-Service verfügbar" }); }
  }

  function startServer() {
    var command = "NODE=/usr/bin/node; [ -x \"$NODE\" ] || NODE=node; " +
      "APPDIR=/media/cryptofs/apps/usr/palm/applications/" + APP_ID + "; " +
      "[ -f \"$APPDIR/server.js\" ] || APPDIR=/media/developer/apps/usr/palm/applications/" + APP_ID + "; " +
      "nohup \"$NODE\" \"$APPDIR/server.js\" >/tmp/photobrowser-server.log 2>&1 &";
    lunaCall("luna://org.webosbrew.hbchannel.service/exec", { command: command });
  }

  function fileUrl(path) {
    return BASE + "/file?path=" + encodeURIComponent(path);
  }

  function thumbUrl(path) {
    return BASE + "/thumb?path=" + encodeURIComponent(path);
  }

  function waitForServer(triesLeft) {
    fetch(BASE + "/api/roots").then(function (r) {
      if (!r.ok) { throw new Error("server not ready"); }
      return r.json();
    }).then(function (data) {
      statusBox.classList.add("hidden");
      rootItems = (data.roots || []).map(function (root) {
        return { folder: true, name: root.label, path: root.path };
      });
      showRoots();
    }).catch(function () {
      if (triesLeft > 0) {
        setTimeout(function () { waitForServer(triesLeft - 1); }, 500);
      } else {
        statusText.textContent = "Server nicht erreichbar";
        statusSub.textContent = "Root und Homebrew Channel werden benötigt. " +
          "Starte Homebrew Channel einmal, sodass der Root-Dienst läuft, und öffne diese App erneut.";
        document.querySelector(".spinner").classList.add("hidden");
      }
    });
  }

  function showRoots() {
    items = rootItems || [];
    mediaItems = [];
    currentPath = null;
    parentPath = null;
    crumb.textContent = "Quellen";
    render();
  }

  function columnCount() {
    var card = grid.querySelector(".card");
    if (!card) { return 1; }
    var size = THUMB_SIZES[settings.thumb] || THUMB_SIZES[1];
    var usable = grid.clientWidth - 64;
    return Math.max(1, Math.floor(usable / (size.w + 18)));
  }

  function setFocus(index) {
    if (!items.length) { return; }
    focusIndex = Math.max(0, Math.min(items.length - 1, index));
    var cards = grid.querySelectorAll(".card");
    for (var i = 0; i < cards.length; i++) {
      if (i === focusIndex) {
        cards[i].classList.add("focused");
        cards[i].scrollIntoView({ block: "nearest" });
      } else {
        cards[i].classList.remove("focused");
      }
    }
  }

  function openItem(item) {
    if (item.folder) {
      loadDir(item.path);
    } else {
      var index = mediaItems.indexOf(item);
      if (index >= 0) { openMedia(index); }
    }
  }

  function showDecodeStatus(text) {
    decodeStatusText.textContent = text || "Bild wird verarbeitet …";
    decodeStatus.classList.remove("hidden");
  }

  function hideDecodeStatus() {
    decodeStatus.classList.add("hidden");
  }

  function showMediaError(item, detail) {
    hideDecodeStatus();
    mediaErrorText.textContent = item.name + " konnte nicht angezeigt werden. " + detail;
    mediaError.classList.remove("hidden");
    if (viewerVideo) { viewerVideo.pause(); }
  }

  function hideMediaError() {
    mediaError.classList.add("hidden");
  }

  function sharpenPass(context, width, height) {
    var image;
    try {
      image = context.getImageData(0, 0, width, height);
    } catch (error) {
      return;
    }
    var src = image.data;
    var out = context.createImageData(width, height);
    var dst = out.data;
    var amount = 0.35;
    for (var y = 1; y < height - 1; y++) {
      for (var x = 1; x < width - 1; x++) {
        var index = (y * width + x) * 4;
        var left = index - 4;
        var right = index + 4;
        var up = index - width * 4;
        var down = index + width * 4;
        for (var c = 0; c < 3; c++) {
          var value = src[index + c] * (1 + 4 * amount) -
            amount * (src[left + c] + src[right + c] + src[up + c] + src[down + c]);
          dst[index + c] = value < 0 ? 0 : (value > 255 ? 255 : value);
        }
        dst[index + 3] = src[index + 3];
      }
    }
    for (var edge = 0; edge < width; edge++) {
      var topIndex = edge * 4;
      var bottomIndex = ((height - 1) * width + edge) * 4;
      for (var t = 0; t < 4; t++) {
        dst[topIndex + t] = src[topIndex + t];
        dst[bottomIndex + t] = src[bottomIndex + t];
      }
    }
    for (var row = 0; row < height; row++) {
      var leftIndex = row * width * 4;
      var rightIndex = (row * width + width - 1) * 4;
      for (var s = 0; s < 4; s++) {
        dst[leftIndex + s] = src[leftIndex + s];
        dst[rightIndex + s] = src[rightIndex + s];
      }
    }
    context.putImageData(out, 0, 0);
  }

  function drawPreparedSource(source, width, height) {
    if (width * height > MAX_PIXELS) {
      throw new Error("too large");
    }
    var targetWidth = window.innerWidth;
    var targetHeight = Math.max(1, window.innerHeight - 50);
    var fit = (FIT_MODES[settings.fit] || FIT_MODES[0]).mode;
    var scale = fit === "cover" ?
      Math.max(targetWidth / width, targetHeight / height) :
      Math.min(targetWidth / width, targetHeight / height);
    var drawWidth = Math.round(width * scale);
    var drawHeight = Math.round(height * scale);

    viewerCanvas.width = targetWidth;
    viewerCanvas.height = targetHeight;
    var context = viewerCanvas.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.fillStyle = "#000";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(source,
      (targetWidth - drawWidth) / 2, (targetHeight - drawHeight) / 2,
      drawWidth, drawHeight);

    if (scale > 1.05 && sharpenEnabled()) {
      showDecodeStatus("Vergrößern und Schärfen …");
      sharpenPass(context, targetWidth, targetHeight);
      hideDecodeStatus();
    }

    viewerCanvas.classList.remove("hidden");
    viewerImg.classList.add("hidden");
  }

  function renderRgbaToViewer(rgba, width, height) {
    var full = document.createElement("canvas");
    full.width = width;
    full.height = height;
    var fullContext = full.getContext("2d");
    var imageData = fullContext.createImageData(width, height);
    imageData.data.set(rgba);
    fullContext.putImageData(imageData, 0, 0);
    drawPreparedSource(full, width, height);
    full.width = 0;
    full.height = 0;
  }

  function renderBitmapToViewer(item, useFallbackDecoder) {
    showDecodeStatus("Bild wird vergrößert und geschärft …");
    fetch(fileUrl(item.path)).then(function (r) {
      if (!r.ok) { throw new Error("fetch failed"); }
      return r.arrayBuffer();
    }).then(function (buffer) {
      if (!viewerOpen || currentMediaItem !== item) { return; }
      if (useFallbackDecoder) {
        var rgba;
        var width;
        var height;
        if (JPEG_EXTS[item.ext]) {
          if (typeof window.jpegDecode !== "function") { throw new Error("no jpeg decoder"); }
          var decoded = window.jpegDecode(new Uint8Array(buffer), { useTArray: true, formatAsRGBA: true });
          width = decoded.width;
          height = decoded.height;
          rgba = decoded.data;
        } else if (PNG_EXTS[item.ext]) {
          if (typeof UPNG === "undefined") { throw new Error("no png decoder"); }
          var image = UPNG.decode(buffer);
          width = image.width;
          height = image.height;
          if (width * height > MAX_PIXELS) { throw new Error("too large"); }
          var frames = UPNG.toRGBA8(image);
          rgba = new Uint8Array(frames[0]);
        } else {
          throw new Error("no fallback decoder");
        }
        renderRgbaToViewer(rgba, width, height);
        rgba = null;
        hideDecodeStatus();
        return;
      }
      if (typeof createImageBitmap !== "function") {
        throw new Error("no createImageBitmap");
      }
      return createImageBitmap(new Blob([buffer])).then(function (bitmap) {
        if (!viewerOpen || currentMediaItem !== item) {
          if (bitmap.close) { bitmap.close(); }
          return;
        }
        drawPreparedSource(bitmap, bitmap.width, bitmap.height);
        if (bitmap.close) { bitmap.close(); }
        hideDecodeStatus();
      });
    }).catch(function () {
      if (!viewerOpen || currentMediaItem !== item) { return; }
      if (!useFallbackDecoder && (JPEG_EXTS[item.ext] || PNG_EXTS[item.ext])) {
        fallbackTried = true;
        renderBitmapToViewer(item, true);
        return;
      }
      showMediaError(item, "Der TV konnte das Bild nicht laden – vermutlich zu groß für den TV-Speicher oder CMYK/JPEG2000.");
    });
  }

  function renderTiff(item) {
    if (typeof UTIF === "undefined") {
      showMediaError(item, "Der TIFF-Decoder ist nicht geladen.");
      return;
    }
    showDecodeStatus("TIFF wird gelesen …");
    fetch(fileUrl(item.path)).then(function (r) {
      if (!r.ok) { throw new Error("fetch failed"); }
      return r.arrayBuffer();
    }).then(function (buffer) {
      if (!viewerOpen || currentMediaItem !== item) { return; }
      var ifds = UTIF.decode(buffer);
      if (!ifds.length) { throw new Error("no ifd"); }
      UTIF.decodeImage(buffer, ifds[0]);
      var rgba = UTIF.toRGBA8(ifds[0]);
      renderRgbaToViewer(rgba, ifds[0].width, ifds[0].height);
      hideDecodeStatus();
    }).catch(function () {
      if (viewerOpen && currentMediaItem === item) {
        showMediaError(item, "Die TIFF-Datei ist beschädigt, zu groß oder enthält eine nicht unterstützte Kompression.");
      }
    });
  }

  function showMedia(index) {
    if (index < 0 || index >= mediaItems.length) { return; }
    hideMediaError();
    hideDecodeStatus();
    mediaIndex = index;
    currentMediaItem = mediaItems[index];
    fallbackTried = false;
    viewerLabel.textContent = currentMediaItem.name;

    viewerImg.classList.add("hidden");
    viewerVideo.classList.add("hidden");
    viewerCanvas.classList.add("hidden");
    viewerImg.removeAttribute("src");
    viewerVideo.pause();
    viewerVideo.removeAttribute("src");

    if (currentMediaItem.kind === "video") {
      viewerVideo.classList.remove("hidden");
      viewerVideo.src = fileUrl(currentMediaItem.path);
      viewerVideo.load();
      var playResult = viewerVideo.play();
      if (playResult && playResult.catch) { playResult.catch(function () {}); }
    } else if (TIFF_EXTS[currentMediaItem.ext]) {
      renderTiff(currentMediaItem);
    } else {
      viewerImg.classList.remove("hidden");
      viewerImg.src = fileUrl(currentMediaItem.path);
    }
  }

  function openMedia(index) {
    viewerOpen = true;
    applyFitMode();
    viewer.classList.remove("hidden");
    document.body.classList.add("viewer-open");
    showMedia(index);
  }

  function closeViewer() {
    viewerOpen = false;
    hideMediaError();
    hideDecodeStatus();
    viewerImg.removeAttribute("src");
    viewerVideo.pause();
    viewerVideo.removeAttribute("src");
    viewer.classList.add("hidden");
    document.body.classList.remove("viewer-open");
    currentMediaItem = null;
    setFocus(focusIndex);
  }

  function ensureThumb(card) {
    if (card._thumbLoaded) { return; }
    var img = card.querySelector("img.thumb");
    if (!img) { return; }
    card._thumbLoaded = true;
    img.src = thumbUrl(card._item.path);
  }

  function unloadThumb(card) {
    if (!card._thumbLoaded) { return; }
    var img = card.querySelector("img.thumb");
    if (img && img.getAttribute("src")) {
      img.removeAttribute("src");
    }
    card._thumbLoaded = false;
  }

  function setupThumbObserver() {
    if (thumbObserver) {
      thumbObserver.disconnect();
      thumbObserver = null;
    }
    if (typeof IntersectionObserver === "undefined") {
      return;
    }
    thumbObserver = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (entry.isIntersecting) {
          ensureThumb(entry.target);
        } else {
          unloadThumb(entry.target);
        }
      }
    }, { root: grid, rootMargin: "600px 0px" });
  }

  function render() {
    applyThumbSize();
    setupThumbObserver();
    grid.innerHTML = "";
    items.forEach(function (item, i) {
      var card = document.createElement("div");
      card.className = "card" + (i === focusIndex ? " focused" : "");
      card._item = item;
      var name = document.createElement("div");
      name.className = "name";
      name.textContent = item.name;
      if (item.folder) {
        var art = document.createElement("div");
        art.className = "folder-art";
        art.textContent = "\u{1F4C1}";
        card.appendChild(art);
      } else if (item.kind === "video") {
        var videoArt = document.createElement("div");
        videoArt.className = "video-art";
        videoArt.textContent = "\u{1F3AC}";
        card.appendChild(videoArt);
      } else if (TIFF_EXTS[item.ext]) {
        var tiffArt = document.createElement("div");
        tiffArt.className = "folder-art";
        tiffArt.textContent = "\u{1F5BC}️";
        card.appendChild(tiffArt);
      } else {
        var img = document.createElement("img");
        img.className = "thumb";
        img.alt = item.name;
        img.addEventListener("error", function () {
          var placeholder = document.createElement("div");
          placeholder.className = "folder-art";
          placeholder.textContent = "\u{1F5BC}️";
          if (img.parentNode === card) {
            card.replaceChild(placeholder, img);
          }
        });
        card.appendChild(img);
        if (thumbObserver) {
          thumbObserver.observe(card);
        } else {
          ensureThumb(card);
        }
      }
      card.appendChild(name);
      card.addEventListener("click", function () {
        setFocus(i);
        openItem(item);
      });
      grid.appendChild(card);
    });
    empty.classList.toggle("hidden", items.length > 0);
    setFocus(focusIndex);
  }

  function loadDir(path) {
    var sortMode = SORT_MODES[settings.sort] || SORT_MODES[0];
    fetch(BASE + "/api/list?path=" + encodeURIComponent(path) +
      "&sort=" + sortMode.sort + "&order=" + sortMode.order).then(function (r) {
      return r.json();
    }).then(function (data) {
      if (data.error) {
        crumb.textContent = data.error;
        return;
      }
      currentPath = data.path;
      parentPath = data.parent;
      crumb.textContent = data.path;
      var folders = (data.folders || []).map(function (folder) {
        return { folder: true, name: folder.name, path: folder.path };
      });
      var images = (data.images || []).map(function (image) {
        return { folder: false, kind: "image", name: image.name, path: image.path, ext: image.ext };
      });
      var videos = (data.videos || []).map(function (video) {
        return { folder: false, kind: "video", name: video.name, path: video.path, ext: video.ext };
      });
      items = folders.concat(images, videos);
      mediaItems = images.concat(videos);
      focusIndex = 0;
      render();
    }).catch(function () {
      crumb.textContent = "Fehler beim Laden";
    });
  }

  function openSettings() {
    settingsOpen = true;
    settingsIndex = 0;
    sortBeforeSettings = settings.sort;
    renderSettings();
    settingsBox.classList.remove("hidden");
  }

  function closeSettings() {
    settingsOpen = false;
    settingsBox.classList.add("hidden");
    if (sortBeforeSettings !== settings.sort) {
      if (currentPath) {
        loadDir(currentPath);
      } else {
        showRoots();
      }
    }
  }

  function renderSettings() {
    document.getElementById("set-thumb").textContent = (THUMB_SIZES[settings.thumb] || THUMB_SIZES[1]).label;
    document.getElementById("set-sort").textContent = (SORT_MODES[settings.sort] || SORT_MODES[0]).label;
    document.getElementById("set-fit").textContent = (FIT_MODES[settings.fit] || FIT_MODES[0]).label;
    document.getElementById("set-sharpen").textContent = (SHARPEN_MODES[settings.sharpen] || SHARPEN_MODES[0]).label;
    var rows = settingsBox.querySelectorAll(".setting-row");
    for (var i = 0; i < rows.length; i++) {
      if (i === settingsIndex) {
        rows[i].classList.add("focused");
      } else {
        rows[i].classList.remove("focused");
      }
    }
  }

  function cycleSetting(row, direction) {
    var keys = ["thumb", "sort", "fit", "sharpen"];
    var lengths = [THUMB_SIZES.length, SORT_MODES.length, FIT_MODES.length, SHARPEN_MODES.length];
    var key = keys[row];
    settings[key] = (settings[key] + direction + lengths[row]) % lengths[row];
    saveSettings();
    applyThumbSize();
    applyFitMode();
    renderSettings();
  }

  function handleSettingsKey(key, code) {
    if (key === "ArrowUp") {
      settingsIndex = (settingsIndex + 3) % 4;
      renderSettings();
    } else if (key === "ArrowDown") {
      settingsIndex = (settingsIndex + 1) % 4;
      renderSettings();
    } else if (key === "ArrowLeft") {
      cycleSetting(settingsIndex, -1);
    } else if (key === "ArrowRight" || key === "Enter" || code === 13) {
      cycleSetting(settingsIndex, 1);
    }
  }

  function goBack() {
    if (mediaError && !mediaError.classList.contains("hidden")) {
      hideMediaError();
      if (viewerOpen) { closeViewer(); }
      return;
    }
    if (settingsOpen) {
      closeSettings();
      return;
    }
    if (viewerOpen) {
      closeViewer();
      return;
    }
    if (currentPath === null) { return; }
    if (parentPath && parentPath !== currentPath) {
      loadDir(parentPath);
    } else {
      showRoots();
    }
  }

  function handleKey(ev) {
    var key = ev.key;
    var code = ev.keyCode;
    if (key === "Escape" || code === 461 || key === "Backspace") {
      ev.preventDefault();
      goBack();
      return;
    }
    if (mediaError && !mediaError.classList.contains("hidden")) {
      if (key === "Enter" || code === 13) {
        ev.preventDefault();
        goBack();
      }
      return;
    }
    if (settingsOpen) {
      ev.preventDefault();
      handleSettingsKey(key, code);
      return;
    }
    if (viewerOpen) {
      ev.preventDefault();
      if (currentMediaItem && currentMediaItem.kind === "video") {
        if (key === "Enter" || code === 13) {
          if (viewerVideo.paused) {
            var playResult = viewerVideo.play();
            if (playResult && playResult.catch) { playResult.catch(function () {}); }
          } else {
            viewerVideo.pause();
          }
        } else if (key === "ArrowLeft") {
          viewerVideo.currentTime = Math.max(0, viewerVideo.currentTime - 10);
        } else if (key === "ArrowRight") {
          viewerVideo.currentTime = Math.min(viewerVideo.duration || 0, viewerVideo.currentTime + 10);
        } else if (key === "ArrowUp") {
          viewerVideo.volume = Math.min(1, viewerVideo.volume + 0.1);
        } else if (key === "ArrowDown") {
          viewerVideo.volume = Math.max(0, viewerVideo.volume - 0.1);
        }
      } else {
        if (key === "ArrowLeft") {
          showMedia(Math.max(0, mediaIndex - 1));
        } else if (key === "ArrowRight") {
          showMedia(Math.min(mediaItems.length - 1, mediaIndex + 1));
        }
      }
      return;
    }

    var cols = columnCount();
    if (key === "ArrowLeft") {
      ev.preventDefault();
      setFocus(focusIndex - 1);
    } else if (key === "ArrowRight") {
      ev.preventDefault();
      setFocus(focusIndex + 1);
    } else if (key === "ArrowUp") {
      ev.preventDefault();
      if (focusIndex < cols) {
        openSettings();
      } else {
        setFocus(focusIndex - cols);
      }
    } else if (key === "ArrowDown") {
      ev.preventDefault();
      setFocus(focusIndex + cols);
    } else if (key === "Enter" || code === 13) {
      ev.preventDefault();
      if (items[focusIndex]) { openItem(items[focusIndex]); }
    }
  }

  viewerImg.addEventListener("load", function () {
    if (!viewerOpen || !currentMediaItem || currentMediaItem.kind !== "image") {
      return;
    }
    if (ANIMATED_EXTS[currentMediaItem.ext] || fallbackTried) {
      return;
    }
    var width = viewerImg.naturalWidth;
    var height = viewerImg.naturalHeight;
    if (!width || !height) {
      return;
    }
    var targetWidth = window.innerWidth;
    var targetHeight = Math.max(1, window.innerHeight - 50);
    var fit = (FIT_MODES[settings.fit] || FIT_MODES[0]).mode;
    var scale = fit === "cover" ?
      Math.max(targetWidth / width, targetHeight / height) :
      Math.min(targetWidth / width, targetHeight / height);
    if (scale > 1.05 && sharpenEnabled()) {
      renderBitmapToViewer(currentMediaItem, false);
    }
  });

  viewerImg.addEventListener("error", function () {
    if (!viewerOpen || !currentMediaItem || currentMediaItem.kind !== "image" || !viewerImg.getAttribute("src")) {
      return;
    }
    if (JPEG_EXTS[currentMediaItem.ext] || PNG_EXTS[currentMediaItem.ext]) {
      fallbackTried = true;
      renderBitmapToViewer(currentMediaItem, true);
    } else {
      showMediaError(currentMediaItem, "Der TV kann dieses Bildformat nicht dekodieren.");
    }
  });

  viewerVideo.addEventListener("error", function () {
    if (viewerOpen && currentMediaItem && currentMediaItem.kind === "video" && viewerVideo.getAttribute("src")) {
      showMediaError(currentMediaItem, "Der TV-Player kann dieses Videoformat/diesen Codec nicht abspielen.");
    }
  });

  document.addEventListener("keydown", handleKey);
  grid.addEventListener("mousemove", function (ev) {
    var node = ev.target;
    while (node && node !== grid && node.className.indexOf("card") === -1) {
      node = node.parentNode;
    }
    if (!node || node === grid) { return; }
    var index = Array.prototype.indexOf.call(grid.children, node);
    if (index >= 0 && index !== focusIndex) { setFocus(index); }
  });

  applyThumbSize();
  applyFitMode();
  startServer();
  waitForServer(30);
})();
