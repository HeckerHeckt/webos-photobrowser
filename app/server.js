"use strict";

var http = require("http");
var fs = require("fs");
var path = require("path");
var urlLib = require("url");
var crypto = require("crypto");
var childProcess = require("child_process");

var PORT = 9876;
var THUMB_DIR = "/tmp/photobrowser-cache";
var ALLOWED_ROOTS = ["/media/internal", "/media/usb", "/tmp/usb", "/mnt", "/home/root"];

var IMAGE_EXTS = {
  ".jpg": true, ".jpeg": true, ".jfif": true, ".pjpeg": true, ".png": true,
  ".apng": true, ".gif": true, ".webp": true, ".bmp": true, ".svg": true,
  ".ico": true, ".avif": true, ".tif": true, ".tiff": true
};

var VIDEO_EXTS = {
  ".mp4": true, ".m4v": true, ".webm": true, ".mkv": true, ".mov": true,
  ".avi": true, ".3gp": true, ".ogv": true, ".ts": true, ".m2ts": true,
  ".mpg": true, ".mpeg": true, ".flv": true, ".wmv": true
};

var MIME_TYPES = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".jfif": "image/jpeg",
  ".pjpeg": "image/jpeg", ".png": "image/png", ".apng": "image/png",
  ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".avif": "image/avif",
  ".tif": "image/tiff", ".tiff": "image/tiff",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
  ".mkv": "video/x-matroska", ".mov": "video/quicktime", ".avi": "video/x-msvideo",
  ".3gp": "video/3gpp", ".ogv": "video/ogg", ".ts": "video/mp2t",
  ".m2ts": "video/mp2t", ".mpg": "video/mpeg", ".mpeg": "video/mpeg",
  ".flv": "video/x-flv", ".wmv": "video/x-ms-wmv",
  ".json": "application/json", ".html": "text/html", ".js": "text/javascript",
  ".css": "text/css"
};

var GST_AVAILABLE = false;
var thumbQueue = [];
var thumbActive = 0;

try {
  fs.mkdirSync(THUMB_DIR);
} catch (ignored) {}

childProcess.exec("gst-launch-1.0 --version", { timeout: 5000 }, function (error) {
  GST_AVAILABLE = !error;
});

function realpathSafe(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    return null;
  }
}

function isAllowed(target) {
  var real = realpathSafe(target);
  if (!real) {
    return false;
  }
  for (var i = 0; i < ALLOWED_ROOTS.length; i++) {
    var root = realpathSafe(ALLOWED_ROOTS[i]) || ALLOWED_ROOTS[i];
    if (real === root || real.indexOf(root + "/") === 0) {
      return true;
    }
  }
  return false;
}

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function sendJson(res, payload, status) {
  var body = JSON.stringify(payload);
  res.writeHead(status || 200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  });
  res.end(body);
}

function apiRoots() {
  var roots = [];
  var seen = {};
  var i;
  for (i = 0; i < ALLOWED_ROOTS.length; i++) {
    var root = ALLOWED_ROOTS[i];
    try {
      if (fs.statSync(root).isDirectory()) {
        roots.push({ path: root, label: path.basename(root) || root });
        seen[realpathSafe(root) || root] = true;
      }
    } catch (ignored) {}
  }
  try {
    var mounts = fs.readFileSync("/proc/mounts", "utf8").split("\n");
    for (i = 0; i < mounts.length; i++) {
      var parts = mounts[i].split(" ");
      if (parts.length < 2) {
        continue;
      }
      var mountPoint = parts[1];
      if (mountPoint === "/" || mountPoint === "/proc" || mountPoint === "/sys" ||
          mountPoint === "/dev" || mountPoint === "/run" || mountPoint === "/var" ||
          mountPoint === "/tmp") {
        continue;
      }
      var allowed = false;
      for (var j = 0; j < ALLOWED_ROOTS.length; j++) {
        if (mountPoint.indexOf(ALLOWED_ROOTS[j]) === 0) {
          allowed = true;
          break;
        }
      }
      if (allowed && !seen[mountPoint]) {
        seen[mountPoint] = true;
        roots.push({ path: mountPoint, label: path.basename(mountPoint) || mountPoint });
      }
    }
  } catch (ignored) {}
  return { roots: roots };
}

function compareEntries(a, b, sort, order) {
  var result = 0;
  if (sort === "date") {
    result = a.mtime - b.mtime;
  } else if (sort === "size") {
    result = a.size - b.size;
  } else {
    result = a.name.toLowerCase() < b.name.toLowerCase() ? -1 :
      (a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);
  }
  return order === "desc" ? -result : result;
}

function apiList(target, sort, order) {
  if (!isAllowed(target)) {
    return { payload: { error: "Pfad nicht erlaubt" }, status: 403 };
  }
  var entries;
  try {
    if (!fs.statSync(target).isDirectory()) {
      return { payload: { error: "Kein Ordner" }, status: 400 };
    }
    entries = fs.readdirSync(target);
  } catch (error) {
    return { payload: { error: "Kein Zugriff" }, status: 403 };
  }

  var folders = [];
  var images = [];
  var videos = [];
  for (var i = 0; i < entries.length; i++) {
    var name = entries[i];
    if (name.charAt(0) === ".") {
      continue;
    }
    var entryPath = path.join(target, name);
    var stat;
    try {
      stat = fs.lstatSync(entryPath);
    } catch (error) {
      continue;
    }
    if (stat.isDirectory()) {
      folders.push({ name: name, path: entryPath, size: 0, mtime: stat.mtime.getTime() });
    } else if (stat.isFile()) {
      var ext = path.extname(name).toLowerCase();
      var record = {
        name: name, path: entryPath, size: stat.size,
        mtime: stat.mtime.getTime(), ext: ext
      };
      if (IMAGE_EXTS[ext]) {
        images.push(record);
      } else if (VIDEO_EXTS[ext]) {
        videos.push(record);
      }
    }
  }

  folders.sort(function (a, b) { return compareEntries(a, b, sort, order); });
  images.sort(function (a, b) { return compareEntries(a, b, sort, order); });
  videos.sort(function (a, b) { return compareEntries(a, b, sort, order); });

  var parent = path.dirname(target.replace(/\/+$/, "")) || "/";
  if (!isAllowed(parent) || parent === target) {
    parent = null;
  }
  return {
    payload: { path: target, parent: parent, folders: folders, images: images, videos: videos },
    status: 200
  };
}

function parseRange(header, size) {
  if (!header) {
    return null;
  }
  var match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) {
    return null;
  }
  var start;
  var end;
  if (match[1] === "") {
    var suffix = parseInt(match[2], 10);
    if (!suffix) {
      return "invalid";
    }
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = parseInt(match[1], 10);
    end = match[2] === "" ? size - 1 : Math.min(parseInt(match[2], 10), size - 1);
  }
  if (isNaN(start) || isNaN(end) || start > end || start >= size) {
    return "invalid";
  }
  return { start: start, end: end };
}

function sendFile(req, res, target, allowAnyPath) {
  if (!allowAnyPath && !isAllowed(target)) {
    sendJson(res, { error: "Pfad nicht erlaubt" }, 403);
    return;
  }
  var stat;
  try {
    stat = fs.statSync(target);
    if (!stat.isFile()) {
      throw new Error("not a file");
    }
  } catch (error) {
    sendJson(res, { error: "Datei nicht gefunden" }, 404);
    return;
  }

  var ext = path.extname(target).toLowerCase();
  var mime = MIME_TYPES[ext] || "application/octet-stream";
  var range = parseRange(req.headers.range, stat.size);

  if (range === "invalid") {
    res.writeHead(416, {
      "Content-Range": "bytes */" + stat.size,
      "Access-Control-Allow-Origin": "*"
    });
    res.end();
    return;
  }

  var headers = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "max-age=3600",
    "Access-Control-Allow-Origin": "*"
  };

  if (req.method === "HEAD") {
    headers["Content-Length"] = stat.size;
    res.writeHead(200, headers);
    res.end();
    return;
  }

  if (range) {
    headers["Content-Range"] = "bytes " + range.start + "-" + range.end + "/" + stat.size;
    headers["Content-Length"] = range.end - range.start + 1;
    res.writeHead(206, headers);
    var part = fs.createReadStream(target, { start: range.start, end: range.end });
    part.pipe(res);
    part.on("error", function () { res.end(); });
    return;
  }

  headers["Content-Length"] = stat.size;
  res.writeHead(200, headers);
  var stream = fs.createReadStream(target);
  stream.pipe(res);
  stream.on("error", function () { res.end(); });
}

function pumpThumbs() {
  while (thumbActive < 2 && thumbQueue.length) {
    var job = thumbQueue.shift();
    thumbActive++;
    convertThumb(job);
  }
}

function convertThumb(job) {
  var tmpPath = job.outPath + ".tmp";
  var command = "gst-launch-1.0 filesrc location=" + shellQuote(job.target) +
    " ! decodebin ! videoscale ! video/x-raw,width=480 ! videoconvert ! jpegenc quality=82" +
    " ! filesink location=" + shellQuote(tmpPath);
  childProcess.exec(command, { timeout: 20000 }, function (error) {
    thumbActive--;
    pumpThumbs();
    fs.rename(tmpPath, job.outPath, function (renameError) {
      if (!error && !renameError) {
        try {
          var stat = fs.statSync(job.outPath);
          if (stat.size > 0) {
            sendFile(job.req, job.res, job.outPath, true);
            return;
          }
        } catch (ignored) {}
      }
      sendFile(job.req, job.res, job.target);
    });
  });
}

function sendThumb(req, res, target) {
  if (!isAllowed(target)) {
    sendJson(res, { error: "Pfad nicht erlaubt" }, 403);
    return;
  }
  var stat;
  try {
    stat = fs.statSync(target);
  } catch (error) {
    sendJson(res, { error: "Datei nicht gefunden" }, 404);
    return;
  }
  if (!GST_AVAILABLE) {
    sendFile(req, res, target);
    return;
  }
  var key = crypto.createHash("sha1").update(realpathSafe(target) + ":" + stat.size + ":" + stat.mtime.getTime()).digest("hex");
  var outPath = path.join(THUMB_DIR, key + ".jpg");
  fs.stat(outPath, function (error, cached) {
    if (!error && cached.size > 0) {
      sendFile(req, res, outPath, true);
      return;
    }
    thumbQueue.push({ target: target, outPath: outPath, req: req, res: res });
    pumpThumbs();
  });
}

var server = http.createServer(function (req, res) {
  var parsed = urlLib.parse(req.url, true);
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Range"
    });
    res.end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, { error: "Nur GET/HEAD" }, 405);
    return;
  }

  if (parsed.pathname === "/api/roots") {
    sendJson(res, apiRoots());
  } else if (parsed.pathname === "/api/list") {
    var target = parsed.query.path;
    if (!target) {
      sendJson(res, { error: "path fehlt" }, 400);
      return;
    }
    var sort = parsed.query.sort === "date" || parsed.query.sort === "size" ? parsed.query.sort : "name";
    var order = parsed.query.order === "desc" ? "desc" : "asc";
    var result = apiList(target, sort, order);
    sendJson(res, result.payload, result.status);
  } else if (parsed.pathname === "/thumb") {
    var thumbTarget = parsed.query.path;
    if (!thumbTarget) {
      sendJson(res, { error: "path fehlt" }, 400);
      return;
    }
    sendThumb(req, res, thumbTarget);
  } else if (parsed.pathname === "/file") {
    var fileTarget = parsed.query.path;
    if (!fileTarget) {
      sendJson(res, { error: "path fehlt" }, 400);
      return;
    }
    sendFile(req, res, fileTarget);
  } else {
    sendJson(res, { error: "Nicht gefunden" }, 404);
  }
});

server.on("error", function (error) {
  if (error && error.code === "EADDRINUSE") {
    process.exit(0);
  }
  process.exit(1);
});

server.listen(PORT, "0.0.0.0", function () {
  console.log("PhotoBrowser server listening on " + PORT);
});
