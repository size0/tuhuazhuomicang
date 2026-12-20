import { createSelfHostedServer } from './server.mjs';
import { cosObjects } from './cos-objects.mjs';
import { wechatSessionExchange } from './game-http.mjs';

const { PICTURE_ADMIN_ORIGIN: origin, PICTURE_ADMIN_PATH: basePath, PICTURE_ADMIN_DIGEST: adminDigest,
  PICTURE_GAME_APPID: appId, PICTURE_GAME_APP_SECRET: appSecret, PICTURE_SESSION_KEY: sessionKey,
  PICTURE_COS_BUCKET: bucket, PICTURE_COS_REGION: region, PICTURE_COS_SECRET_ID: secretId,
  PICTURE_COS_SECRET_KEY: secretKey, MAP_ADMIN_DATA: dataDirectory } = process.env;
if (!dataDirectory) throw new Error('Map data directory is not configured');
const objects = cosObjects({ bucket, region, secretId, secretKey });
const server = await createSelfHostedServer({ dataDirectory, origin, basePath, adminDigest, appId, sessionKey, objects,
  exchange: wechatSessionExchange(appId, appSecret) });
server.listen(Number(process.env.MAP_ADMIN_PORT ?? 4198), '127.0.0.1');
