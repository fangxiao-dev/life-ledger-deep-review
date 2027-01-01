// A stand-in for the browser's private file system and its Web Locks (Node 22, which CI runs, has neither). It keeps no
// bytes, only how many. disk.onWrite(data) is awaited before a write; disk.emptied resolves when the last file goes.
export function privateFiles() {
  const files = new Map(), locks = new Set();
  let empty;
  const disk = { files, onWrite: null, emptied: new Promise(done => { empty = done; }), restore: () => { delete navigator.storage; delete navigator.locks; } };
  const folder = {
    async getFileHandle(name) {
      let size = 0;
      files.set(name, 0);
      const createWritable = async () => ({
        write: async data => { await disk.onWrite?.(data); size += data.size ?? data.byteLength; },
        close: async () => { files.set(name, size); },
        abort: async () => {},
      });
      return { createWritable, getFile: async () => new Blob([new Uint8Array(size)]) };
    },
    async removeEntry(name) { files.delete(name); if (!files.size) empty(); },
    async *keys() { yield* [...files.keys()]; },
  };
  const request = async (name, options, callback) => {
    if (typeof options === "function") [callback, options] = [options, {}];
    if (locks.has(name)) return callback(null);
    locks.add(name);
    try { return await callback({ name }); } finally { locks.delete(name); }
  };
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  Object.defineProperty(navigator, "storage", { configurable: true, value: { getDirectory: async () => ({ getDirectoryHandle: async () => folder }), estimate: async () => ({}) } });
  return disk;
}
