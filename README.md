# Photo Browser für LG webOS

Foto- und Video-Browser für rooted LG webOS TVs, installierbar direkt über den
**Homebrew Channel**.

## Formate

**Bilder (direkt):** JPG/JPEG (auch progressiv), PNG, APNG, BMP, GIF
(**animiert**), WebP (**animiert**), SVG, ICO, AVIF (je nach TV-Chromium)

**Bilder (extra):** TIFF/TIF – wird per mitgeliefertem JS-Decoder angezeigt,
auch wenn es der TV-Chromium nativ nicht kann.

**Videos:** MP4, M4V, WebM laufen sicher. MKV, MOV, AVI, TS, 3GP, OGV, MPG,
FLV, WMV werden ebenfalls gelistet und versucht – ob sie laufen, hängt vom
Codec im Container ab (H.264/AAC in MP4/MOV/MKV ist meist gut, exotische
Codecs nicht).

**Bekannte Grenzen – kein TV kann das nativ:**
- HEIC/HEIF (iPhone-Fotos) – am PC konvertieren:
  `magick mogrify -format jpg *.heic` (ImageMagick) oder `ffmpeg -i foto.heic foto.jpg`
- JPEG2000 (.jp2) – am PC nach JPG/PNG wandeln
- CMYK-JPEGs (aus Photoshop) – am PC in RGB-JPG wandeln
- Extrem riesige Bilder (>120 MP oder knapper TV-Speicher) können selbst den
  Verkleinerungs-Modus sprengen

**Auto-Verkleinerung:** Kann der TV-Chromium ein JPG/PNG nicht laden (weil es
zu groß ist), schaltet die App automatisch auf einen mitgelieferten JS-Decoder
um, liest das Bild und verkleinert es auf maximal 2560 Kantenlänge – mit
Ladeanzeige. Damit sind auch Riesenfotos anschau- und durchblätterbar, selbst
wenn der TV sie nativ ablehnt. Gleiches gilt für TIFF. Sehr extreme Datei-
größen können am Ende trotzdem am TV-Speicher scheitern.

Wenn ein Bild/Video nicht lädt, zeigt die App jetzt einen klaren Hinweis
(„TV kann nicht dekodieren / zu groß / Codec fehlt") statt eines kaputten
Symbols.

## So wird das ein Homebrew-Repo auf deinem GitHub

1. Ersetze in `apps.json`, `manifest.json` und `README.md` die Platzhalter
   `DEIN-USERNAME` und `DEIN-REPO` (PowerShell, in diesem Ordner):

   ```powershell
   .\anpassen.ps1 -Benutzername DEIN-GITHUB-NAME -Repo webos-photobrowser
   ```

2. Erstelle auf GitHub ein neues Repo (z. B. `webos-photobrowser`) und lade den
   **Inhalt** dieses Ordners hoch (`apps.json`, `manifest.json`, die `.ipk`,
   `app/`, `tools/`, `README.md`). Git-CLI-Alternative:

   ```powershell
   git init
   git add .
   git commit -m "Photo Browser v1.2.0"
   git branch -M main
   git remote add origin https://github.com/DEIN-USERNAME/webos-photobrowser.git
   git push -u origin main
   ```

3. Am TV: **Homebrew Channel → Einstellungen → Add repository** und eintragen:

   ```
   https://raw.githubusercontent.com/DEIN-USERNAME/webos-photobrowser/main/apps.json
   ```

4. **Photo Browser** erscheint im Homebrew Channel → installieren → öffnen.

## Einstellungen (im Raster „Hoch" drücken)

- **Raster-Größe:** Klein / Mittel / Groß – passt die Thumbnail-Kacheln an
- **Sortierung:** Name A–Z/Z–A, Neueste/Älteste zuerst, Größe auf/ab
- **Bildanzeige:** „Ganzes Bild" (komplettes Bild sichtbar) oder „Bildschirm
  füllen" (randlos, kleine Bilder werden vergrößert)
- **Upscaler-Schärfe:** An – vergrößerte Bilder werden mit einem
  Schärfefilter nachbearbeitet, damit sie nicht matschig aussehen
  (animierte GIFs/WebPs bleiben animiert und werden nicht geschärft)

## Performance

- Thumbnails werden erst geladen, wenn sie im Bild sind, und wieder
  entladen, wenn man weit wegscrollt – große Ordner bleiben flüssig
- Der Server erzeugt kleine Thumbnails mit GStreamer, falls auf dem TV
  vorhanden (mit Cache unter `/tmp/photobrowser-cache`), sonst dient das
  Original mit Lazy-Loading als Fallback

## Fernbedienung

- **Raster:** Pfeiltasten navigieren, OK öffnet Ordner/Medium, **Hoch in der
  ersten Zeile öffnet die Einstellungen**
- **Bild:** Links/Rechts = vorheriges/nächstes Bild
- **Video:** OK = Pause/Play, Links/Rechts = ±10 s, Hoch/Runter = Lautstärke
- **Back:** Vollbild schließen / ein Verzeichnis hoch

## Wie es funktioniert

- Beim Start fragt die App den Root-Dienst des Homebrew Channels
  (`luna://org.webosbrew.hbchannel.service/exec`) und startet den mitgelieferten
  `server.js` (Node.js, läuft als root).
- Der Server listet `/media/internal`, alle USB-Mounts unter `/tmp/usb`, `/mnt`
  und `/home/root` und streamt Medien per HTTP mit Range-Support (nötig fürs
  Video-Spulen).
- Animierte GIFs/WebPs laufen als echte Animation, weil Chromium sie nativ rendert.
- Bonus: Der Server ist auch im Heimnetz erreichbar – am PC/Handy
  `http://TV-IP:9876/` öffnen (nur Lesen, auf Medienordner beschränkt).

## Anforderungen

- Root + Homebrew Channel (der Root-Dienst startet den Server automatisch)
- Python3 nur zum Neubau des IPK nötig (`python3 tools/build-ipk.py`)
- Alternative zum Bauen: `ares-package app` aus dem webOS TV CLI

## Credits

- TIFF-Decoding via [UTIF.js](https://github.com/photopea/UTIF.js) (MIT) und
  [pako](https://github.com/nodeca/pako) (MIT) – beide im Ordner `app/lib/`.
