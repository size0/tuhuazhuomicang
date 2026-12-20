export const tables = {
  maps: 'picture_admin_maps_v1',
  players: 'picture_admin_players_v1',
  runs: 'picture_admin_runs_v1',
  best: 'picture_admin_performance_v1',
  cleared: 'picture_admin_cleared_v1',
};

// Node SDK queries return arrays. Document reads inside transactions may return an object.
export async function document(scope, name, id) {
  try {
    const { data } = await scope.collection(name).doc(id).get();
    return Array.isArray(data) ? data[0] : data ?? undefined;
  } catch (error) {
    if (error.code === 'DOCUMENT_NOT_FOUND') return undefined;
    throw error;
  }
}

export async function allPages(query, size = 100) {
  const rows = [];
  for (let offset = 0; ; offset += size) {
    const { data } = await query(offset, size);
    rows.push(...data);
    if (data.length < size) return rows;
  }
}
