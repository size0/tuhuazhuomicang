const partSize = 420000;

export async function uploadPackage(request, data, staged) {
  if (!staged) return request('/api/admin/import', data);
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  if (bytes.length > 17 * 1024 ** 2) throw new Error('关卡包太大');
  const upload = [...crypto.getRandomValues(new Uint8Array(16))]
    .map(value => value.toString(16).padStart(2, '0')).join('');
  let count = 0;
  for (let at = 0; at < bytes.length; at += partSize) {
    const part = bytes.subarray(at, at + partSize);
    const query = new URLSearchParams({ upload, index: count });
    await request('/api/admin/import-part?' + query, part);
    count++;
  }
  return request('/api/admin/import-finish', { upload, count });
}
