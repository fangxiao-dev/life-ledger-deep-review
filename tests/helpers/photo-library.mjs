// A photo library with localStore()'s rules (ui/photo-media.js), and a compression that answers at once, for the
// tests that run without a browser. lib.fail: the code the next saves are refused with.
export function library() {
  let count = 0;
  const lib = { rows: [], fail: "" };
  const refuse = code => Object.assign(new Error(code), { code });
  const shown = row => ({ ...row, url: `library:${row.backupId}` });
  lib.store = {
    list: async (from, to) => lib.rows.filter(row => row.date >= from && row.date <= to).map(shown),
    async save(date, blob, width, height, backupId) {
      if (lib.fail) throw refuse(lib.fail);
      let row = lib.rows.find(item => item.date === date && item.backupId === backupId);
      if (!row) {
        if (lib.rows.filter(item => item.date === date).length >= 3) throw refuse("PHOTO_DAY_LIMIT");
        lib.rows.push(row = { id: `local-${count += 1}`, backupId, date });
      }
      return shown(row);
    },
    async remove(id) { lib.rows = lib.rows.filter(row => row.id !== id); },
  };
  return lib;
}

export const compress = async () => ({ blob: new Blob(["x"]), width: 1, height: 1 });
