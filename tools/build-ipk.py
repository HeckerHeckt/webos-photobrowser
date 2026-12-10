#!/usr/bin/env python3
import gzip
import hashlib
import io
import os
import tarfile

APP_ID = "io.github.photobrowser"
VERSION = "1.3.0"
TITLE = "Photo Browser"
DESCRIPTION = "Foto-Browser fuer Bilder, animierte GIFs und WebPs"

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_DIR = os.path.dirname(HERE)
APP_DIR = os.path.join(REPO_DIR, "app")
IPK_PATH = os.path.join(REPO_DIR, "%s_%s_all.ipk" % (APP_ID, VERSION))

USERNAME_PLACEHOLDER = "HeckerHeckt"
REPO_PLACEHOLDER = "webos-photobrowser"
RAW_BASE = "https://raw.githubusercontent.com/%s/%s/main" % (USERNAME_PLACEHOLDER, REPO_PLACEHOLDER)
SOURCE_URL = "https://github.com/%s/%s" % (USERNAME_PLACEHOLDER, REPO_PLACEHOLDER)

FIXED_MTIME = 1700000000


def make_tar_gz(members):
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for arcname, kind, source, mode in members:
            info = tarfile.TarInfo(arcname)
            info.uid = 0
            info.gid = 0
            info.uname = "root"
            info.gname = "root"
            info.mtime = FIXED_MTIME
            if kind == "dir":
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                tar.addfile(info)
            else:
                data = open(source, "rb").read()
                info.size = len(data)
                info.mode = mode
                tar.addfile(info, io.BytesIO(data))
    return gzip.compress(raw.getvalue(), mtime=0)


def ar_member(name, data):
    header = "%-16s%-12s%-6s%-6s%-8s%-10s`\n" % (name, "0", "0", "0", "100644", str(len(data)))
    out = header.encode("ascii") + data
    if len(data) % 2 == 1:
        out += b"\n"
    return out


def build():
    app_files = []
    total_size = 0
    for root, dirs, files in os.walk(APP_DIR):
        dirs.sort()
        for name in sorted(files):
            source = os.path.join(root, name)
            rel = os.path.relpath(source, APP_DIR).replace(os.sep, "/")
            app_files.append(("./usr/palm/applications/%s/%s" % (APP_ID, rel), "file", source, 0o755 if name.endswith(".sh") else 0o644))
            total_size += os.path.getsize(source)

    data_members = [
        ("./usr/", "dir", None, 0),
        ("./usr/palm/", "dir", None, 0),
        ("./usr/palm/applications/", "dir", None, 0),
        ("./usr/palm/applications/%s/" % APP_ID, "dir", None, 0),
    ]
    for root, dirs, files in os.walk(APP_DIR):
        dirs.sort()
        rel_root = os.path.relpath(root, APP_DIR).replace(os.sep, "/")
        if rel_root != ".":
            data_members.append(("./usr/palm/applications/%s/%s/" % (APP_ID, rel_root), "dir", None, 0))
    data_members.extend(app_files)

    control_text = (
        "Package: %s\n"
        "Version: %s\n"
        "Section: misc\n"
        "Priority: optional\n"
        "Architecture: all\n"
        "Installed-Size: %d\n"
        "Maintainer: webOS community\n"
        "Description: %s\n"
    ) % (APP_ID, VERSION, total_size, DESCRIPTION)

    control_tmp = os.path.join(HERE, "control.tmp")
    with open(control_tmp, "w", newline="\n") as handle:
        handle.write(control_text)
    control_tar = make_tar_gz([("./control", "file", control_tmp, 0o644)])
    os.remove(control_tmp)

    data_tar = make_tar_gz(data_members)
    debian_binary = b"2.0\n"

    ipk = b"!<arch>\n"
    ipk += ar_member("debian-binary", debian_binary)
    ipk += ar_member("control.tar.gz", control_tar)
    ipk += ar_member("data.tar.gz", data_tar)
    with open(IPK_PATH, "wb") as handle:
        handle.write(ipk)

    digest = hashlib.sha256(ipk).hexdigest()
    ipk_name = os.path.basename(IPK_PATH)

    manifest = """{
  "id": "%s",
  "version": "%s",
  "type": "web",
  "title": "%s",
  "appDescription": "%s",
  "iconUri": "%s/app/largeIcon.png",
  "sourceUrl": "%s",
  "rootRequired": true,
  "ipkUrl": "%s/%s",
  "ipkHash": {
    "sha256": "%s"
  }
}
""" % (APP_ID, VERSION, TITLE, DESCRIPTION, RAW_BASE, SOURCE_URL, RAW_BASE, ipk_name, digest)

    apps = """{
  "paging": {
    "page": 1,
    "count": 1,
    "maxPage": 1,
    "itemsTotal": 1,
    "itemsPerPage": 1
  },
  "packages": [
    {
      "id": "%s",
      "title": "%s",
      "iconUri": "%s/app/largeIcon.png",
      "shortDescription": "%s",
      "pool": "main",
      "manifestUrl": "%s/manifest.json",
      "manifest": %s
    }
  ]
}
""" % (APP_ID, TITLE, RAW_BASE, DESCRIPTION, RAW_BASE, manifest.strip())

    with open(os.path.join(REPO_DIR, "manifest.json"), "w", newline="\n") as handle:
        handle.write(manifest)
    with open(os.path.join(REPO_DIR, "apps.json"), "w", newline="\n") as handle:
        handle.write(apps)

    print("IPK: %s" % IPK_PATH)
    print("SHA256: %s" % digest)


if __name__ == "__main__":
    build()
