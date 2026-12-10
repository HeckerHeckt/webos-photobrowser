(function () {
  "use strict";

  var BASE = "http://127.0.0.1:9876";
  var APP_ID = "io.github.photobrowser";
  var TIFF_EXTS = { ".tif": true, ".tiff": true };
  var JPEG_EXTS = { ".jpg": true, ".jpeg": true, ".jfif": true, ".pjpeg": true };
  var PNG_EXTS = { ".png": true, ".apng": true };
  var MAX_EDGE = 2560;
  var MAX_PIXELS = 120000000;

  var grid = document.getElementById("grid");
  var crumb = document.getElementById("crumb");
  var empty = document.getElementById("empty");
  var viewer = document.getElementById("viewer");
  var viewerImg = document.getElementById("viewer-img");
  var viewerVideo = document.getElementById("viewer-video");
  var viewerCanvas = document.getElementById("viewer-canvas");
  var viewerLabel = document.getElementById("viewer-label");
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
  var mediaIndex = -1;
  var currentMediaItem = null;
  var fallbackTried = false;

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
    var usable = grid.clientWidth - 64;
    return Math.max(1, Math.floor(usable / (card.offsetWidth + 18)));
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
    decodeStatusText.textContent = text || "Bild wird verkleinert …";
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

  function drawScaledToViewer(rgba, width, height) {
    if (width * height > MAX_PIXELS) {
      throw new Error("too large");
    }
    var full = document.createElement("canvas");
    full.width = width;
    full.height = height;
    var fullContext = full.getContext("2d");
    var imageData = fullContext.createImageData(width, height);
    imageData.data.set(rgba);
    fullContext.putImageData(imageData, 0, 0);

    var scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    viewerCanvas.width = Math.max(1, Math.round(width * scale));
    viewerCanvas.height = Math.max(1, Math.round(height * scale));
    var context = viewerCanvas.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(full, 0, 0, viewerCanvas.width, viewerCanvas.height);

    full.width = 0;
    full.height = 0;
    viewerCanvas.classList.remove("hidden");
    viewerImg.classList.add("hidden");
  }

  function decodeFallback(item) {
    if (fallbackTried) {
      showMediaError(item, "Der TV konnte das Bild auch nach dem automatischen Verkleinern nicht laden. " +
        "Vermutlich ist es zu groß für den TV-Speicher oder nutzt CMYK/JPEG2000 – am PC nach RGB-JPG/PNG wandeln.");
      return;
    }
    fallbackTried = true;
    showDecodeStatus(item.ext === ".png" || item.ext === ".apng" ?
      "Großes PNG wird gelesen und verkleinert … das kann etwas dauern." :
      "Bild wird gelesen und verkleinert …");

    fetch(fileUrl(item.path)).then(function (r) {
      if (!r.ok) { throw new Error("fetch failed"); }
      return r.arrayBuffer();
    }).then(function (buffer) {
      if (!viewerOpen || currentMediaItem !== item) { return; }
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
        throw new Error("no fallback for ext");
      }
      drawScaledToViewer(rgba, width, height);
      rgba = null;
      hideDecodeStatus();
    }).catch(function () {
      if (viewerOpen && currentMediaItem === item) {
        showMediaError(item, "Der TV konnte das Bild auch nach dem automatischen Verkleinern nicht laden. " +
          "Vermutlich ist es zu groß für den TV-Speicher oder nutzt CMYK/JPEG2000 – am PC nach RGB-JPG/PNG wandeln.");
      }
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
      drawScaledToViewer(rgba, ifds[0].width, ifds[0].height);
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

  function render() {
    grid.innerHTML = "";
    items.forEach(function (item, i) {
      var card = document.createElement("div");
      card.className = "card" + (i === focusIndex ? " focused" : "");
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
        img.loading = "lazy";
        img.src = fileUrl(item.path);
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
    fetch(BASE + "/api/list?path=" + encodeURIComponent(path)).then(function (r) {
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

  function goBack() {
    if (mediaError && !mediaError.classList.contains("hidden")) {
      hideMediaError();
      if (viewerOpen) { closeViewer(); }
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
      setFocus(focusIndex - cols);
    } else if (key === "ArrowDown") {
      ev.preventDefault();
      setFocus(focusIndex + cols);
    } else if (key === "Enter" || code === 13) {
      ev.preventDefault();
      if (items[focusIndex]) { openItem(items[focusIndex]); }
    }
  }

  viewerImg.addEventListener("error", function () {
    if (!viewerOpen || !currentMediaItem || currentMediaItem.kind !== "image" || !viewerImg.getAttribute("src")) {
      return;
    }
    if (JPEG_EXTS[currentMediaItem.ext] || PNG_EXTS[currentMediaItem.ext]) {
      decodeFallback(currentMediaItem);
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

  startServer();
  waitForServer(30);
})();
