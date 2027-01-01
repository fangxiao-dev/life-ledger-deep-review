// The list of the cloud photo walls (state.wallMedia) with rows added at the end of each wall. A row whose id the
// wall already has is left out, so what is there keeps its order, focus point and everything else.
export function appendWallRows(wallMedia, added) {
  const out = { ...wallMedia };
  for (const [wall, rows] of Object.entries(added)) {
    const have = Array.isArray(out[wall]) ? out[wall] : [];
    const ids = new Set(have.map(row => row.id));
    const fresh = rows.filter(row => !ids.has(row.id) && ids.add(row.id)).map(({ blob, size, local, ...row }) => row);
    // A wall with nothing new keeps having no list: an empty one would stop this device bringing its photos up.
    if (fresh.length) out[wall] = [...have, ...fresh];
  }
  return out;
}
