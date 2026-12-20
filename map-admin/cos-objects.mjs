import COS from 'cos-nodejs-sdk-v5';
import { assetTypes } from './validation.mjs';

export function cosObjects({ bucket, region, secretId, secretKey, client }) {
  if (!/^[a-z0-9-]+-\d+$/.test(bucket ?? '') || !/^ap-[a-z]+$/.test(region ?? '')
    || (!client && (!secretId || !secretKey))) throw new Error('COS storage is not configured');
  const cos = client ?? new COS({ SecretId: secretId, SecretKey: secretKey, Protocol: 'https:', Timeout: 10000,
    UploadCheckContentMd5: true });
  function params(id, revision, name) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || !/^[0-9a-f]{64}$/.test(revision) || !Object.hasOwn(assetTypes, name)) {
      throw new Error('Invalid map object key');
    }
    return { Bucket: bucket, Region: region, Key: `picture-hide-and-seek/maps/${id}/${revision}/${name}` };
  }
  function call(method, input) {
    return new Promise((resolve, reject) => cos[method](input, (error, result) => {
      if (error) {
        const code = String(error.code ?? error.statusCode ?? 'error').replaceAll(/[^\w-]/g, '').slice(0, 60);
        reject(new Error('COS ' + method + ' failed: ' + code));
      } else resolve(result);
    }));
  }
  return {
    async put(id, revision, name, bytes) {
      await call('putObject', { ...params(id, revision, name), Body: bytes, ContentType: assetTypes[name], ACL: 'private' });
    },
    async get(id, revision, name) {
      const { Body } = await call('getObject', params(id, revision, name));
      if (!Buffer.isBuffer(Body) || !Body.length) throw new Error('COS returned an invalid map asset');
      return Body;
    },
  };
}
