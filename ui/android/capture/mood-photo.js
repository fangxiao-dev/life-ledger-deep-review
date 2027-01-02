// The photo of the capture panel: what only memory has of it (the compressed picture and its preview address, framing not
// yet recorded, busy, the error and the file to try again), and the look-up, save and removal in this device's photo
// library. No rules: those are ./mood-draft.js. Everything is kept by backupId.
import { compressPhoto, localStore } from "../../photo-media.js";
import { frameOf, saveFrame } from "../../photo-memories.js";

export function createMoodPhoto({ store = localStore(), compress = compressPhoto } = {}) {
  const images = new Map(); // compressed, not in the library yet
  const kept = new Map(); // as the library has them
  const frames = new Map(); // framing to record once the photo is in the library
  let now = { adding: false, removing: false, error: "", file: null, day: null };
  let turn = 0; // a compression that was given up is dropped
  let count = 0; // and so is an older count of a day
  const listeners = new Set();
  const set = patch => { now = { ...now, ...patch }; listeners.forEach(listener => listener()); };

  const list = date => store.list(date, date);
  const find = async (date, id) => (await list(date)).find(photo => photo.backupId === id) || null;
  const release = id => {
    if (images.has(id)) URL.revokeObjectURL(images.get(id).url);
    images.delete(id);
  };
  const drop = id => {
    release(id);
    kept.delete(id);
    frames.delete(id);
  };

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getState: () => now,
    find,
    list,
    drop,
    has: id => images.has(id),
    /** For PhotoControl; null while there is nothing to show. */
    picture(id) {
      const photo = kept.get(id) || images.get(id);
      return photo ? { id, url: photo.url, ...frameOf({ backupId: id }), ...frames.get(id) } : null;
    },
    frame(id, patch) {
      frames.set(id, { ...frames.get(id), ...patch });
      set({});
    },
    /** The library has it: its picture is the one to show, and only the framing not yet recorded stays. */
    adopt(id, photo) {
      release(id);
      kept.set(id, photo);
    },

    /** The new photo's backupId; null when it was given up meanwhile or did not work (error, file). */
    async add(file) {
      const mine = ++turn;
      set({ adding: true, error: "", file: null });
      try {
        const image = await compress(file);
        if (mine !== turn) return null;
        const id = `capture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        images.set(id, { ...image, url: URL.createObjectURL(image.blob) });
        set({ adding: false });
        return id;
      } catch (error) {
        console.warn("Life Ledger: the photo was not prepared", error);
        if (mine === turn) set({ adding: false, error: error?.code || "failed", file });
        return null;
      }
    },
    /** The panel is left: what is being compressed is given up. */
    cancel() {
      turn += 1;
      if (now.adding || now.error || now.file) set({ adding: false, error: "", file: null });
    },
    /** What a save or removal said no longer holds; a photo that was not prepared can still be tried again. */
    dismiss() { if (now.error && !now.file) set({ error: "" }); },

    /** Puts the photo on the day unless the library has it, then records the framing. Rejects when it is not stored. */
    async save(date, id) {
      set({ error: "", file: null });
      try {
        let photo = kept.get(id);
        if (!photo) {
          const image = images.get(id);
          photo = image ? await store.save(date, image.blob, image.width, image.height, id) : await find(date, id);
          if (!photo) throw new Error("photo-missing");
          release(id);
          kept.set(id, photo);
        }
        if (frames.has(id)) {
          // Never fails the save: the photo is on its day now, and the caller has to hear that.
          try { saveFrame(photo, frames.get(id)); frames.delete(id); } catch (error) { console.warn("Life Ledger: the framing was not kept", error); }
        }
        set({});
      } catch (error) {
        console.warn("Life Ledger: the photo was not saved", error);
        set({ error: error?.code || "failed" });
        throw error;
      }
    },
    /** Takes a stored photo out of the library; false: it is still there (error "removal"). */
    async remove(id) {
      const photo = kept.get(id);
      set({ removing: true, error: "", file: null });
      try {
        await store.remove(photo.id);
        drop(id);
        count += 1; // a count still under way may include it
        set({ removing: false, day: now.day && { ...now.day, ids: now.day.ids.filter(other => other !== id) } });
        return true;
      } catch (error) {
        console.warn("Life Ledger: the photo was not removed", error);
        set({ removing: false, error: "removal" });
        return false;
      }
    },

    /** Counts what a day has; the library's own limit still holds if this does not answer. */
    async load(date) {
      const mine = ++count;
      const ids = await list(date).then(photos => photos.map(photo => photo.backupId), () => []);
      if (mine === count) set({ day: { date, ids } });
    },
    /** Photos of that day beside this one. */
    others: (date, id) => (now.day?.date === date ? now.day.ids.filter(other => other !== id).length : 0),
  };
}
