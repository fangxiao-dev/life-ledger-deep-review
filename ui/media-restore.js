// The media of a bundle go back before the records are written (ui/restore-records.js), and are only ever added: a
// restore that stops leaves the records as they were, and a second try stores nothing twice. Nothing here writes
// records; the rows of the cloud photo walls are handed back for that one write.
import { tr } from "./i18n.js";
import { pageState } from "./page.js";
import { addImage, readImage } from "./insight-media.js";
import { sameBytes } from "./media-store.js";
import { MAX_PER_DAY } from "./photo-media.js";
import * as splashMedia from "./splash-media.js";
import { wallStores } from "./wall-store.js";

const WALL = "__wall__", INSIGHT = "__insight__";
// What the hosted edition's server stores (src/wall.js).
export const CLOUD_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime", "video/webm"]);
const TYPE_REFUSED = new Set(["WALL_TYPE_UNSUPPORTED", "WALL_TYPE_MISMATCH"]);
const isDay = photo => photo.date !== WALL && photo.date !== INSIGHT && !window.LifeLedgerMediaBackup.isSplashEntry(photo);
const hosted = () => wallStores.wall.cloudOn();
const serverTakes = photo => CLOUD_TYPES.has(String(photo.contentType).split(";")[0].trim().toLowerCase());

// The day photos of the file that are not here yet and have room, and how many have none (three a day).
async function dayPlan(photos) {
  const fresh = [];
  let full = 0;
  if (photos.length) {
    const dates = photos.map(photo => photo.date).sort(), days = new Map();
    const day = date => days.get(date) || days.set(date, []).get(date);
    for (const row of await pageState.photoMemories.listEntries(dates[0], dates.at(-1))) day(row.date).push(row.backupId);
    for (const photo of photos) {
      const ids = day(photo.date), id = photo.backupId || photo.id;
      if (ids.includes(id)) continue;
      if (ids.length >= MAX_PER_DAY) full += 1;
      else { ids.push(id); fresh.push(photo); }
    }
  }
  return { fresh, full };
}

// What the question before a restore adds: "" when everything fits. Throws when that cannot be worked out.
export async function mediaQuestion(media) {
  const photos = media?.manifest.photos || [];
  const { full } = await dayPlan(photos.filter(isDay));
  const toCloud = hosted() ? photos.filter(photo => photo.date === WALL || photo.date === INSIGHT) : [];
  const refused = toCloud.filter(photo => !serverTakes(photo)).length;
  let own = 0;
  for (const [, items] of await wallsToSeed(toCloud.filter(serverTakes))) own += items.filter(item => item.size !== undefined).length;
  return [full && tr("backup.mediaNoRoom", { n: full }), refused && tr("backup.mediaTypeAsk", { n: refused }),
    own && tr("backup.mediaAlsoUpload", { n: own })].filter(Boolean).join("\n");
}

// The notice after a restore that left something out, or "".
export function leftOut({ day, type, different }) {
  if (!type && !different) return day ? tr("backup.mediaDayFull", { n: day }) : "";
  return [tr("toast.restored"), day && tr("backup.mediaDayLeft", { n: day }),
    different && tr("backup.mediaDifferent", { n: different }), type && tr("backup.mediaTypeLeft", { n: type })].filter(Boolean).join("\n");
}

const fail = (reason, cause) => Object.assign(new Error(reason, { cause }), { restoreFailure: reason });
const fromFile = work => work.catch(cause => { throw fail("mediaBroken", cause); });

// In a browser the room that ran out is what it gives this site, not the whole device.
const fullStore = () => pageState.desktopNativeBackup || pageState.androidNativeBackup ? "deviceFull" : "siteFull";

export function reasonOf(error) {
  if (error.restoreFailure) return error.restoreFailure;
  if (error.code === "PHOTO_LOCAL_FULL" || error.name === "QuotaExceededError") return fullStore();
  if (error.code === "PHOTO_LIBRARY_FULL" || error.code === "PHOTO_MONTHLY_LIMIT") return "mediaCloudFull";
  if (error.code === "MEDIA_REDIRECTED" || error.status === 401 || error.status === 403) return "mediaSignedOut";
  // fetch() without a connection throws a TypeError.
  if (pageState.cloudMode && error instanceof TypeError) return "mediaOffline";
  return "mediaStopped";
}

// Why the question before a restore could not be worked out.
export function uncheckedText(error) {
  const reason = reasonOf(error);
  return tr(`backup.${["mediaOffline", "mediaSignedOut", "mediaWallFirst"].includes(reason) ? reason : "mediaNoCheck"}`);
}

// Gives a stopped restore its message: why, that the records are as before, and what stays.
export function explained(error, stored) {
  const failure = typeof error === "object" && error ? error : new Error(String(error));
  const why = failure.notice || tr(`backup.${reasonOf(failure)}`);
  return Object.assign(failure, { notice: stored ? `${why}\n${tr("backup.mediaKept")}` : why });
}

// Local editions: what is not stored yet against the browser's estimate. Without an estimate the restore goes on.
async function checkSpace(photos) {
  let free;
  try {
    const { quota, usage = 0 } = await navigator.storage.estimate();
    if (quota > 0) free = quota - usage;
  } catch { /* no estimate */ }
  const sizes = list => list.reduce((sum, photo) => sum + Number(photo.size), 0);
  if (free === undefined || sizes(photos) <= free) return;
  let need = sizes((await dayPlan(photos.filter(isDay))).fresh);
  const walls = {};
  for (const photo of photos) {
    if (isDay(photo)) continue;
    const here = photo.date === WALL
      ? (walls[photo.wall] ||= new Set((await wallStores[photo.wall].list()).items.filter(row => row.size !== undefined).map(row => row.id))).has(photo.id)
      : photo.date === INSIGHT ? await readImage(photo.id) : await splashMedia.has(photo.backupId);
    if (!here) need += Number(photo.size);
  }
  if (need > free) throw fail(fullStore());
}

// Hosted edition: of the walls the file adds to, those without a list yet, with this device's photos that belong in
// it. Writing a list without them would hide them for good.
async function wallsToSeed(photos) {
  const found = [];
  if (!hosted()) return found;
  for (const [wall, files] of Object.entries(wallStores)) {
    const listed = new Set((files.cloudList() || []).map(row => row.id));
    if (!photos.some(photo => photo.date === WALL && photo.wall === wall && !listed.has(photo.id))) continue;
    const { seeding, items } = await files.list().catch(cause => { throw fail("mediaWallFirst", cause); });
    if (seeding) found.push([wall, items]);
  }
  return found;
}

// media: the picked bundle. bridge: the native chunk bridge. say: shows the progress. Resolves with { rows: the new
// rows of each cloud wall, left: what was left out, by reason, stored: how many files of the bundle are here now }.
export async function restoreMedia(media, bridge, say) {
  const done = { rows: {}, left: { day: 0, type: 0, different: 0 }, stored: 0 };
  if (!media) return done;
  const photos = media.manifest.photos, native = Boolean(media.androidImport && media.androidUri);
  const rows = wall => done.rows[wall] ||= [];
  let count = 0, source, unsent = new Map();
  const store = async (photo, blob) => {
    say?.(tr("backup.mediaProgress", { i: ++count, n: photos.length }));
    let result;
    try {
      if (photo.date === WALL) {
        const row = { id: photo.id, name: photo.name || "", type: photo.contentType, created: photo.createdAt || 0, x: photo.x, y: photo.y };
        // Other bytes under the id of a photo that still waits here must not take its place in the cloud first.
        const waiting = unsent.get(photo.wall)?.find(item => item.id === photo.id);
        const own = waiting && await wallStores[photo.wall].read(waiting);
        result = own && !await sameBytes(own, blob) ? "different" : await wallStores[photo.wall].add({ ...row, blob });
        if (result !== "different" && hosted()) rows(photo.wall).push(row); // listed only once its file is there
      } else if (photo.date === INSIGHT) result = await addImage(photo.id, blob);
      else if (isDay(photo)) await pageState.photoMemories.restorePhoto(photo, blob);
      else result = await splashMedia.restore(photo, blob);
    } catch (error) {
      // A full day must not stop the rest (M2-18), nor a type the server does not take.
      if (error?.code === "PHOTO_DAY_LIMIT") done.left.day += 1;
      else if (TYPE_REFUSED.has(error?.code)) done.left.type += 1;
      else throw error;
      return;
    }
    if (result === "different") done.left.different += 1;
    else done.stored += 1;
  };
  const { parseBundlePreview, parseBundleStream } = window.LifeLedgerMediaBackup;
  const open = () => fromFile(globalThis.LifeLedgerCore.backup.androidReadSource(bridge, media.androidUri));
  const confirmed = manifest => { if (JSON.stringify(manifest) !== JSON.stringify(media.manifest)) throw fail("mediaBroken"); };
  try {
    // The whole file is checked before the first write.
    say?.(tr("backup.mediaChecking"));
    if (native) {
      source = await open();
      confirmed(await fromFile(parseBundlePreview(source, source.length)));
      await fromFile(source.close()); // a native checksum mismatch shows here
    } else for (const entry of media.entries) await fromFile(entry.blob.arrayBuffer());
    if (!hosted()) await checkSpace(photos);
    unsent = new Map(await wallsToSeed(photos));
    // One file in memory at a time.
    if (native) {
      source = await open();
      const parsed = await fromFile(parseBundleStream(source, source.length));
      confirmed(parsed.manifest);
      for (const entry of parsed.entries) await store(entry.photo, await fromFile(entry.readBlob()));
      await fromFile(source.close());
    } else for (const entry of media.entries) await store(entry.photo, new Blob([await fromFile(entry.blob.arrayBuffer())], { type: entry.blob.type }));
    // This device's photos of a wall without a list go up only when the file has brought something to that wall, and
    // are listed before the file's items.
    const going = [...unsent].filter(([wall]) => done.rows[wall]);
    const total = going.reduce((sum, [, items]) => sum + items.filter(item => item.size !== undefined).length, 0);
    let sent = 0;
    for (const [wall, items] of going) {
      const own = [];
      for (const item of items) {
        const blob = await wallStores[wall].read(item);
        if (!blob) continue;
        say?.(tr("backup.mediaOwnProgress", { i: ++sent, n: total }));
        // Never listed: its row would show the cloud's other picture and hide the one here.
        if (await wallStores[wall].add({ ...item, blob }) === "different") {
          throw Object.assign(new Error("wall id holds other bytes"), { notice: tr("backup.mediaWallConflict", { name: item.name }) });
        }
        own.push(item);
      }
      done.rows[wall].unshift(...own);
    }
  } catch (error) {
    throw explained(error, done.stored);
  } finally { await source?.close().catch(() => {}); }
  return done;
}
