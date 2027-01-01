// Strict, add-only access to stored media, for export and restore: the photo walls and the insight screenshots
// (IndexedDB rows, /api/wall/<id>) and, for reading, the day photos in the cloud.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isMediaId = id => UUID.test(id);
function wallUrl(id) {
  if (!isMediaId(id)) throw new Error("invalid media id");
  return `/api/wall/${id}`;
}

// Whether the browser says for certain that `bytes` more do not fit here. Without an estimate, writing tells.
export async function cannotFit(bytes) {
  try {
    const { quota, usage = 0, usageDetails } = await navigator.storage.estimate();
    // Without usageDetails (WebKit) the usage can be far too high after a private file was written: only the quota holds.
    return quota > 0 && bytes > (usageDetails ? quota - usage : quota);
  } catch { return false; }
}

export async function request(url, options) {
  // Never followed: a 307 or 308 would send the picture on to another address. A redirect is the sign-in page,
  // not the server's answer.
  const response = await fetch(url, { credentials: "same-origin", redirect: "manual", ...options });
  if (response.type === "opaqueredirect" || response.redirected) throw Object.assign(new Error("media request redirected"), { code: "MEDIA_REDIRECTED" });
  return response;
}
async function failure(response) {
  const data = await response.json().catch(() => ({}));
  return Object.assign(new Error(data.error || `media ${response.status}`), { status: response.status, code: data.code });
}

// null only when the server says it has no such file; anything else that is not the file throws.
export async function readRemote(url, absent, type) {
  const response = await request(url);
  if (!response.ok) {
    const error = await failure(response);
    if (response.status === 404 && absent.includes(error.code)) return null;
    throw error;
  }
  if (!type.test(response.headers.get("content-type") || "")) throw Object.assign(new Error("not a media file"), { status: response.status });
  return response.blob();
}
export const readCloudMedia = async id => readRemote(wallUrl(id), ["WALL_NOT_FOUND"], /^(image|video)\//);

export async function sameBytes(a, b) {
  if (a.size !== b.size) return false;
  const [x, y] = await Promise.all([a, b].map(async blob => new Uint8Array(await blob.arrayBuffer())));
  return x.every((byte, i) => byte === y[i]);
}

// "added", "same" (already there with these bytes) or "different" (the id holds other bytes, which stay).
export async function addCloudMedia(id, blob, type = blob.type) {
  const response = await request(wallUrl(id), { method: "PUT", headers: { "content-type": type }, body: blob });
  if (!response.ok) throw await failure(response);
  const data = await response.json();
  if (data?.ok !== true) throw new Error("upload not confirmed");
  if (!data.existing) return "added";
  // The server does not compare: it answers "existing" for any file under this id.
  const kept = await readCloudMedia(id);
  if (!kept) throw new Error("existing media cannot be read");
  return await sameBytes(kept, blob) ? "same" : "different";
}

// run(mode, work): one IndexedDB transaction on the store, which looks up and writes. A row that has a file is never
// changed; one that lost its file gets it, keeps everything else and counts as added.
export async function addLocal(run, row) {
  let kept;
  await run("readwrite", store => {
    const found = store.get(row.id);
    found.onsuccess = () => {
      kept = found.result;
      if (!kept) store.add(row);
      else if (!kept.blob) store.put({ ...kept, blob: row.blob });
    };
    return found;
  });
  if (!kept?.blob) return "added";
  return await sameBytes(kept.blob, row.blob) ? "same" : "different";
}
