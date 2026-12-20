import { RequestError } from '../validation.mjs';

const partSize = 420000;
const maxParts = Math.ceil(17 * 1024 ** 2 / partSize);
const uploadId = /^[a-f0-9]{32}$/;
const segment = (upload, index) => 'picture-admin/ingest/' + upload + '/' + index;

export function cloudUploads(app, bucketRoot) {
  async function stage(upload, index, buffer) {
    if (typeof upload !== 'string' || !uploadId.test(upload) || !/^\d{1,2}$/.test(index ?? '')
      || Number(index) >= maxParts || buffer.length < 1 || buffer.length > partSize) {
      throw new RequestError(422, '上传分片无效');
    }
    const path = segment(upload, Number(index));
    const { fileID } = await app.uploadFile({ cloudPath: path, fileContent: buffer });
    if (fileID !== bucketRoot + path) throw new Error('Upload storage endpoint mismatch');
  }

  function names(upload, count) {
    if (typeof upload !== 'string' || !uploadId.test(upload) || !Number.isInteger(count) || count < 1 || count > maxParts) {
      throw new RequestError(422, '分片清单无效');
    }
    return Array.from({ length: count }, (_, index) => bucketRoot + segment(upload, index));
  }

  async function join(upload, count, limit) {
    const files = names(upload, count);
    const parts = [];
    let size = 0;
    for (let index = 0; index < files.length; index += 5) {
      const batch = await Promise.all(files.slice(index, index + 5)
        .map(fileID => app.downloadFile({ fileID })));
      for (const { fileContent } of batch) {
        if (!Buffer.isBuffer(fileContent) || !fileContent.length || fileContent.length > partSize) {
          throw new RequestError(422, '分片读取失败，请重试导入');
        }
        size += fileContent.length;
        if (size > limit) throw new RequestError(413, '关卡包太大');
        parts.push(fileContent);
      }
    }
    try { return JSON.parse(Buffer.concat(parts, size).toString('utf8')); }
    catch (_) { throw new RequestError(422, '关卡包 JSON 格式无效'); }
  }

  async function remove(upload, count) {
    try { await app.deleteFile({ fileList: names(upload, count) }); }
    catch (error) { console.warn('Staging file cleanup failed', error.code || error.name); }
  }

  return { stage, join, remove };
}
