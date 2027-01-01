(function attachMediaBackup(root) {
  "use strict";

  const MAGIC_TEXT = "LIFELEDGERMEDIA1\n";
  const MAGIC = new TextEncoder().encode(MAGIC_TEXT);
  const FORMAT = "life-ledger-media-backup";
  // Version 2 is written only for what version 1 cannot hold (any other media, a note of missing files, a manifest over
  // 10 MiB), so every other bundle stays readable for builds that know version 1 only. Both versions are read.
  const VERSION = 2;
  // Entries that are not a day photo carry one of these marks instead of a date, and only these types.
  const WALL = "__wall__", INSIGHT = "__insight__";
  const MARK_TYPES = { __splash_image__: ["image/"], __splash_audio__: ["audio/"], [WALL]: ["image/", "video/"], [INSIGHT]: ["image/"] };
  const WALLS = ["wall", "wall2", "wall3"];
  const MISSING_KINDS = ["day", "wall", "insight", "splash"];
  const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // as src/wall.js
  const STREAM_CHUNK_BYTES = 64 * 1024;
  const MAX_V1_MANIFEST_BYTES = 10 * 1024 * 1024;
  const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
  const MAX_PHOTO_BYTES = 1_200_000;
  const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

  function uint32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return bytes;
  }

  async function readExact(source, length) {
    const out = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      const part = await source.read(length - offset);
      if (!part || part.byteLength === 0) throw new Error("Unexpected media backup content");
      out.set(part.subarray(0, Math.min(part.byteLength, length - offset)), offset);
      offset += part.byteLength;
      if (offset < length && part.byteLength === 0) throw new Error("Unexpected media backup content");
    }
    return out;
  }

  const markOf = photo => typeof photo?.date === "string" && Object.hasOwn(MARK_TYPES, photo.date) ? photo.date : "";
  const isSplashEntry = photo => markOf(photo).startsWith("__splash_");

  function isRealDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
  }

  // Day photos in a version 1 file are checked as ever (only their size), so old files keep opening.
  const optional = (value, type) => value === undefined || value === null || typeof value === type;
  const optionalNumbers = photo => ["width", "height", "createdAt"].every(key => optional(photo[key], "number"));
  const text = value => typeof value === "string" && value !== "";
  const focus = value => typeof value === "number" && value >= 0 && value <= 100;
  function validateEntries(photos, version) {
    const seen = new Set(), files = new Map();
    const invalid = () => { throw new Error("Invalid media record"); };
    const once = key => { if (seen.has(key)) invalid(); seen.add(key); };
    for (const photo of photos) {
      const mark = markOf(photo), size = version === 1 ? Number(photo?.size) : photo?.size;
      if (!Number.isInteger(size) || size < 1 || size > (mark ? MAX_MEDIA_BYTES : MAX_PHOTO_BYTES)) invalid();
      if (!mark) {
        if (version === 1) continue;
        const key = photo.backupId || photo.id, dayType = typeof photo.contentType === "string" ? photo.contentType.toLowerCase() : "";
        if (!isRealDate(photo.date) || !text(photo.id) || !text(key) || !optionalNumbers(photo)
          || !(dayType.startsWith("image/") || dayType.startsWith("application/octet-stream"))) invalid();
        once(`day ${photo.date} ${key}`); // the id the restore goes by
        continue;
      }
      const type = typeof photo.contentType === "string" ? photo.contentType.toLowerCase() : "";
      if (!MARK_TYPES[mark].some(prefix => type.startsWith(prefix)) || !optional(photo.name, "string")
        || !optionalNumbers(photo)) invalid();
      if (isSplashEntry(photo)) {
        if (typeof photo.backupId !== "string" || !photo.backupId.trim()) invalid();
        once(`splash ${photo.backupId}`);
        continue;
      }
      if (version === 1 || typeof photo.id !== "string" || !MEDIA_ID.test(photo.id)) invalid();
      const id = photo.id.toLowerCase(), file = `${size} ${type}`;
      if (mark === WALL && !(WALLS.includes(photo.wall) && focus(photo.x) && focus(photo.y))) invalid();
      once(`${mark === WALL ? photo.wall : mark} ${id}`);
      // Walls and insights store a file under its id alone: one id cannot stand for two files.
      if (files.has(id) && files.get(id) !== file) invalid();
      files.set(id, file);
    }
  }

  function validateManifest(manifest) {
    if (manifest?.format === FORMAT && Number.isInteger(manifest.version) && manifest.version > VERSION) throw new Error("unsupported-media-version");
    if (manifest?.format !== FORMAT || ![1, VERSION].includes(manifest?.version) || !Array.isArray(manifest.photos) || !manifest.backup) {
      throw new Error("Unsupported media backup");
    }
    const { missing } = manifest;
    if (missing !== undefined && !(manifest.version === VERSION && missing && typeof missing === "object" && !Array.isArray(missing)
      && Object.entries(missing).every(([kind, count]) => MISSING_KINDS.includes(kind) && Number.isInteger(count) && count > 0))) {
      throw new Error("Invalid media manifest");
    }
    validateEntries(manifest.photos, manifest.version);
  }

  function photoManifestEntry(photo, size, type) {
    // A size that is not a number would only be noticed after the header is written.
    // With read() the type cannot come from the Blob: the native writer lists every entry before reading it.
    if (!Number.isInteger(size) || (photo.read && !text(photo.contentType))) throw new Error("Invalid media record");
    return {
      id: photo.id,
      backupId: photo.backupId || photo.id,
      date: photo.date,
      contentType: photo.contentType || type || "application/octet-stream",
      size,
      width: photo.width || 0,
      height: photo.height || 0,
      createdAt: photo.createdAt || 0,
      ...(isSplashEntry(photo) && photo.name ? { name: String(photo.name).slice(0, 80) } : {}),
      // A wall item's name is its file name and comes back exactly.
      ...(photo.date === WALL && photo.name !== undefined ? { name: photo.name } : {}),
      ...(photo.date === WALL ? { wall: photo.wall, x: photo.x, y: photo.y } : {}),
    };
  }

  // An expired sign-in answers a photo URL with a login page (200, text/html): that must fail the export, not
  // be packed as a "photo" that never opens again (M2-19).
  async function readPhoto(photo, fetcher) {
    const response = await fetcher(photo.url, { credentials: "same-origin" });
    if (!response.ok || response.redirected) throw new Error(`Unable to read photo ${photo.id}`);
    const blob = await response.blob();
    const type = String(response.headers?.get?.("content-type") || blob.type || "").toLowerCase();
    const allowed = [...(MARK_TYPES[markOf(photo)] || ["image/"]), "application/octet-stream"];
    if (type && !allowed.some(prefix => type.startsWith(prefix))) throw new Error(`Unable to read photo ${photo.id}`);
    return blob;
  }

  // An entry brings either `read()` (a Blob) with its `size` known beforehand, or a `url`.
  async function readEntry(photo, fetcher) {
    if (!photo.read) return readPhoto(photo, fetcher);
    const blob = await photo.read();
    if (blob?.size !== photo.size) throw new Error(`Invalid media record for photo ${photo.id}`);
    return blob;
  }

  // The bytes before the first entry. Refuses whatever the reader below would refuse.
  function bundleHeader(backup, photoMeta, missing) {
    const lost = Object.fromEntries(Object.entries(missing || {}).filter(([, count]) => count !== 0));
    const manifest = {
      format: FORMAT,
      version: photoMeta.some(markOf) || Object.keys(lost).length ? VERSION : 1,
      exportedAt: new Date().toISOString(),
      backup,
      photos: photoMeta,
      ...(Object.keys(lost).length ? { missing: lost } : {}),
    };
    const encode = () => new TextEncoder().encode(JSON.stringify(manifest));
    let manifestBytes = encode();
    if (manifest.version === 1 && manifestBytes.length > MAX_V1_MANIFEST_BYTES) {
      manifest.version = VERSION;
      manifestBytes = encode();
    }
    if (manifestBytes.length > MAX_MANIFEST_BYTES) throw new Error("Invalid media manifest");
    // Stricter than the reader, which still opens old version 1 files with any date.
    if (!photoMeta.every(photo => markOf(photo) || isRealDate(photo.date))) throw new Error("Invalid media record");
    validateManifest(manifest);
    return [MAGIC, uint32(manifestBytes.length), manifestBytes];
  }

  async function writeBundle(sink, backup, photos, fetcher = fetch, missing) {
    const photoMeta = [];
    for (const photo of photos) {
      if (photo.read) photoMeta.push(photoManifestEntry(photo, photo.size));
      else {
        const blob = await readPhoto(photo, fetcher);
        photoMeta.push(photoManifestEntry(photo, blob.size, blob.type));
      }
    }
    for (const part of bundleHeader(backup, photoMeta, missing)) await sink.write(part);
    for (let index = 0; index < photos.length; index += 1) {
      const photo = photos[index];
      // Each photo blob is scoped to one loop iteration so export stays bounded.
      const blob = await readEntry(photo, fetcher);
      if (blob.size !== photoMeta[index].size) throw new Error(`Invalid media record for photo ${photo.id}`);
      await copyBlobInChunks(blob, sink);
    }
  }

  async function copyBlobInChunks(blob, sink) {
    let offset = 0;
    while (offset < blob.size) {
      const slice = blob.slice(offset, offset + STREAM_CHUNK_BYTES);
      const bytes = new Uint8Array(await slice.arrayBuffer());
      await sink.write(bytes);
      offset += bytes.byteLength;
    }
  }

  // The browser builds the file from the Blobs themselves, without copying their bytes into the page.
  async function createBundle(backup, photos, fetcher = fetch, missing) {
    const blobs = [], photoMeta = [];
    for (const photo of photos) {
      const blob = await readEntry(photo, fetcher);
      blobs.push(blob);
      photoMeta.push(photoManifestEntry(photo, blob.size, blob.type));
    }
    return new Blob([...bundleHeader(backup, photoMeta, missing), ...blobs], { type: "application/x-life-ledger-media" });
  }

  async function isBundle(file) {
    if (!(file instanceof Blob) || file.size < MAGIC.length + 4) return false;
    const bytes = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
    return bytes.every((byte, index) => byte === MAGIC[index]);
  }

  // Errors raised after the magic matched say so: such a file is a broken or newer bundle, never a JSON backup.
  const inBundle = error => {
    if (error && typeof error === "object") error.inBundle = true;
    throw error;
  };

  async function parseBundleHeader(source, fileSize) {
    const magic = await readExact(source, MAGIC.length);
    if (!magic.every((byte, index) => byte === MAGIC[index])) throw new Error("Invalid Life Ledger media backup");
    try {
      const lengthBytes = await readExact(source, 4);
      const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, true);
      if (!manifestLength || manifestLength > MAX_MANIFEST_BYTES) throw new Error("Invalid media manifest");
      const manifestBytes = await readExact(source, manifestLength);
      const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
      if (manifest?.version === 1 && manifestLength > MAX_V1_MANIFEST_BYTES) throw new Error("Invalid media manifest");
      validateManifest(manifest);
      const headerEnd = MAGIC.length + 4 + manifestLength;
      if (headerEnd > fileSize) throw new Error("Invalid media manifest");
      let end = headerEnd;
      for (const photo of manifest.photos) {
        end += Number(photo.size);
        if (end > fileSize) throw new Error("Invalid media record");
      }
      if (end !== fileSize) throw new Error("Unexpected media backup content");
      return { manifest, headerEnd };
    } catch (error) { return inBundle(error); }
  }

  // For a preview: the checked manifest alone, no entry's bytes are read.
  async function parseBundleManifest(source, fileSize) {
    return (await parseBundleHeader(source, fileSize)).manifest;
  }

  async function parseBundle(file) {
    if (!await isBundle(file)) throw new Error("Invalid Life Ledger media backup");
    const source = {
      offset: 0,
      async read(length) {
        const end = Math.min(file.size, this.offset + length);
        const chunk = new Uint8Array(await file.slice(this.offset, end).arrayBuffer());
        this.offset = end;
        return chunk;
      },
    };
    const { manifest, headerEnd } = await parseBundleHeader(source, file.size);
    let offset = headerEnd;
    const entries = manifest.photos.map(photo => {
      const blob = file.slice(offset, offset += Number(photo.size), photo.contentType);
      return { photo, blob };
    });
    return { manifest, entries };
  }

  async function parseBundleStream(source, fileSize) {
    const { manifest, headerEnd } = await parseBundleHeader({ read: length => source.read(length) }, fileSize);
    let next = 0; // the source only moves forward; -1 while a read runs, and for good once one failed
    const entries = manifest.photos.map((photo, index) => ({
      photo,
      async readBlob() {
        if (index !== next) throw new Error("Media entries must be read in order, each once");
        next = -1;
        const bytes = await readExact(source, Number(photo.size)).catch(inBundle);
        next = index + 1;
        return new Blob([bytes], { type: photo.contentType || "application/octet-stream" });
      },
    }));
    return { manifest, entries };
  }

  async function parseBundlePreview(source, fileSize) {
    const { manifest, entries } = await parseBundleStream(source, fileSize);
    // Validate all advertised bytes before the restore can replace any records.
    for (const entry of entries) await entry.readBlob();
    return manifest;
  }

  root.LifeLedgerMediaBackup = {
    FORMAT,
    MAGIC_TEXT,
    STREAM_CHUNK_BYTES,
    VERSION,
    createBundle,
    writeBundle,
    parseBundle,
    parseBundleStream,
    parseBundlePreview,
    parseBundleManifest,
    isBundle,
    isSplashEntry,
  };
})(window);
