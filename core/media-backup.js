(function attachMediaBackup(root) {
  "use strict";

  const MAGIC_TEXT = "LIFELEDGERMEDIA1\n";
  const MAGIC = new TextEncoder().encode(MAGIC_TEXT);
  const FORMAT = "life-ledger-media-backup";
  // Version 2 is written only when the opening quote's media are included, so every other bundle stays readable for
  // builds that know version 1 only. Both versions are read.
  const VERSION = 2;
  const SPLASH_TYPES = { __splash_image__: "image/", __splash_audio__: "audio/" };
  const STREAM_CHUNK_BYTES = 64 * 1024;
  const MAX_MANIFEST_BYTES = 10 * 1024 * 1024;
  const MAX_PHOTO_BYTES = 1_200_000;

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

  function validatePhotoMeta(photo, fileSize, offset) {
    const size = Number(photo.size);
    if (!Number.isInteger(size) || size < 1 || size > MAX_PHOTO_BYTES || offset + size > fileSize) {
      throw new Error("Invalid media record");
    }
    return size;
  }

  // The opening quote's pictures and music travel in `photos` with one of two marks instead of a date.
  const isSplashEntry = photo => typeof photo?.date === "string" && Object.hasOwn(SPLASH_TYPES, photo.date);

  function isRealDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(`${value}T00:00:00Z`);
    return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
  }

  // Day photos in a version 1 file are checked exactly as before (only their size, in validatePhotoMeta).
  const optional = (value, type) => value === undefined || value === null || typeof value === type;
  function validateEntries(photos, version) {
    const ids = new Set();
    for (const photo of photos) {
      const valid = isSplashEntry(photo)
        ? typeof photo.contentType === "string" && photo.contentType.toLowerCase().startsWith(SPLASH_TYPES[photo.date])
          && optional(photo.name, "string") && ["width", "height", "createdAt"].every(key => optional(photo[key], "number"))
          && typeof photo.backupId === "string" && photo.backupId.trim() && !ids.has(photo.backupId)
        : version === 1 || isRealDate(photo?.date);
      if (!valid) throw new Error("Invalid media record");
      if (isSplashEntry(photo)) ids.add(photo.backupId);
    }
  }

  function validateManifest(manifest) {
    if (manifest?.format !== FORMAT || ![1, VERSION].includes(manifest?.version) || !Array.isArray(manifest.photos) || !manifest.backup) {
      throw new Error("Unsupported media backup");
    }
    validateEntries(manifest.photos, manifest.version);
  }

  function photoManifestEntry(photo, blob) {
    if (blob.size > MAX_PHOTO_BYTES) throw new Error("Invalid media record");
    return {
      id: photo.id,
      backupId: photo.backupId || photo.id,
      date: photo.date,
      contentType: photo.contentType || blob.type || "application/octet-stream",
      size: blob.size,
      width: photo.width || 0,
      height: photo.height || 0,
      createdAt: photo.createdAt || 0,
      ...(isSplashEntry(photo) && photo.name ? { name: String(photo.name).slice(0, 80) } : {}),
    };
  }

  // An expired sign-in answers a photo URL with a login page (200, text/html): that must fail the export, not
  // be packed as a "photo" that never opens again (M2-19).
  async function readPhoto(photo, fetcher) {
    const response = await fetcher(photo.url, { credentials: "same-origin" });
    if (!response.ok || response.redirected) throw new Error(`Unable to read photo ${photo.id}`);
    const blob = await response.blob();
    const type = String(response.headers?.get?.("content-type") || blob.type || "").toLowerCase();
    if (type && !type.startsWith(isSplashEntry(photo) ? SPLASH_TYPES[photo.date] : "image/") && !type.startsWith("application/octet-stream")) throw new Error(`Unable to read photo ${photo.id}`);
    return blob;
  }

  async function inspectPhoto(photo, fetcher = fetch) {
    return photoManifestEntry(photo, await readPhoto(photo, fetcher));
  }

  async function writeBundle(sink, backup, photos, fetcher = fetch) {
    const photoMeta = [];
    for (const photo of photos) {
      photoMeta.push(await inspectPhoto(photo, fetcher));
    }
    const version = photos.some(isSplashEntry) ? VERSION : 1;
    // Never write a version 2 file that the reader below would refuse.
    if (version === VERSION) {
      validateEntries(photoMeta, version);
      if (photoMeta.some(photo => !photo.size)) throw new Error("Invalid media record");
    }
    const manifest = {
      format: FORMAT,
      version,
      exportedAt: new Date().toISOString(),
      backup,
      photos: photoMeta,
    };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    if (!manifestBytes.length || manifestBytes.length > MAX_MANIFEST_BYTES) throw new Error("Invalid media manifest");
    await sink.write(MAGIC);
    await sink.write(uint32(manifestBytes.length));
    await sink.write(manifestBytes);
    for (let index = 0; index < photos.length; index += 1) {
      const photo = photos[index];
      const blob = await readPhoto(photo, fetcher);
      try {
        if (blob.size !== photoMeta[index].size) throw new Error(`Invalid media record for photo ${photo.id}`);
        await copyBlobInChunks(blob, sink);
      } finally {
        // Each photo blob is scoped to one loop iteration so export stays bounded.
      }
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

  async function createBundle(backup, photos, fetcher = fetch) {
    const chunks = [];
    await writeBundle({ write: async chunk => chunks.push(chunk) }, backup, photos, fetcher);
    return new Blob(chunks, { type: "application/x-life-ledger-media" });
  }

  async function isBundle(file) {
    if (!(file instanceof Blob) || file.size < MAGIC.length + 4) return false;
    const bytes = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
    return bytes.every((byte, index) => byte === MAGIC[index]);
  }

  async function parseBundleHeader(source, fileSize) {
    const magic = await readExact(source, MAGIC.length);
    if (!magic.every((byte, index) => byte === MAGIC[index])) throw new Error("Invalid Life Ledger media backup");
    const lengthBytes = await readExact(source, 4);
    const manifestLength = new DataView(lengthBytes.buffer).getUint32(0, true);
    if (!manifestLength || manifestLength > MAX_MANIFEST_BYTES) throw new Error("Invalid media manifest");
    const manifestBytes = await readExact(source, manifestLength);
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
    validateManifest(manifest);
    const headerEnd = MAGIC.length + 4 + manifestLength;
    if (headerEnd > fileSize) throw new Error("Invalid media manifest");
    return { manifest, headerEnd };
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
    const entries = [];
    for (const photo of manifest.photos) {
      const size = validatePhotoMeta(photo, file.size, offset);
      entries.push({ photo, blob: file.slice(offset, offset + size, photo.contentType) });
      offset += size;
    }
    if (offset !== file.size) throw new Error("Unexpected media backup content");
    return { manifest, entries };
  }

  async function parseBundleStream(source, fileSize) {
    const { manifest, headerEnd } = await parseBundleHeader({ read: length => source.read(length) }, fileSize);
    let offset = headerEnd;
    const entries = [];
    for (const photo of manifest.photos) {
      const size = validatePhotoMeta(photo, fileSize, offset);
      offset += size;
      entries.push({
        photo,
        async readBlob() {
          const bytes = await readExact(source, size);
          return new Blob([bytes], { type: photo.contentType || "application/octet-stream" });
        },
      });
    }
    if (offset !== fileSize) throw new Error("Unexpected media backup content");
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
    isBundle,
    isSplashEntry,
  };
})(window);
