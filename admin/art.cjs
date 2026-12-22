'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {createHash,randomUUID} = require('node:crypto')
const {PNG} = require('pngjs')
const {onlineMap} = require('../minigame/js/catalog')
const sum = b => createHash('sha256').update(b).digest('hex')
const invalid = message => { throw Object.assign(Error(message),{status:400}) }

function png(bytes) {
  if (bytes.length<45 || bytes.length>5*1024*1024 || bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') invalid('请使用 5 MB 以内的 PNG 图片')
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (!width || !height || width>4096 || height>4096 || width*height>6000000 || bytes[24]>8 || bytes[28]!==0)
    invalid('请使用 600 万像素以内的非隔行 8 位 PNG')
  try { PNG.sync.read(bytes,{checkCRC:true}) } catch (_) { invalid('图片解码失败，请重新导出 PNG') }
  return {width,height}
}
function prepare(raw,page,board,icons) {
  const {width,height} = png(board)
  const art = {...png(icons),board:sum(board),icons:sum(icons)}
  const scene = raw.scene || [0,0,raw.width,raw.height]
  if (scene[2]!==width || scene[3]!==height) invalid('玩家图尺寸与关卡坐标不一致')
  try { return onlineMap({...raw,page,art,scene}) } catch (e) { invalid(e.message) }
}
function bucket() {
  const {PICTURE_COS_BUCKET:Bucket,PICTURE_COS_REGION:Region,PICTURE_COS_SECRET_ID:SecretId,PICTURE_COS_SECRET_KEY:SecretKey} = process.env
  if (![Bucket,Region,SecretId,SecretKey].some(Boolean)) return null
  if (![Bucket,Region,SecretId,SecretKey].every(Boolean)) throw Error('存储桶配置缺失')
  const COS = require('cos-nodejs-sdk-v5')
  const client = new COS({SecretId,SecretKey,Protocol:'https:',Timeout:15000,FileParallelLimit:2})
  const object = hash=>({Bucket,Region,Key:'huabao-classic/maps/'+hash+'.png'})
  return {
    async put(hash,bytes) {
      await client.putObject({...object(hash),Body:bytes,ContentType:'image/png'})
    },
    async get(hash) {
      const res = await client.getObject(object(hash))
      return Buffer.from(res.Body)
    }
  }
}
function store(file,cos) {
  const dir = file===':memory:' ? null : path.join(path.dirname(file),'map-art')
  const memory = new Map()
  if (dir) fs.mkdirSync(dir,{recursive:true,mode:0o700})
  function save(hash,bytes) {
    if (!dir) return memory.set(hash,bytes)
    const temp = path.join(dir,randomUUID())
    fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600})
    fs.renameSync(temp,path.join(dir,hash+'.png'))
  }
  async function put(bytes) {
    const hash = sum(bytes)
    if (cos) {
      await cos.put(hash,bytes)
      if (sum(await cos.get(hash))!==hash) throw Error('图片上传校验失败')
    }
    save(hash,bytes)
  }
  async function get(hash) {
    if (!/^[0-9a-f]{64}$/.test(hash)) invalid('图片标识无效')
    const local = dir && path.join(dir,hash+'.png')
    const bytes = dir ? (fs.existsSync(local) && fs.readFileSync(local)) : memory.get(hash)
    if (bytes && sum(bytes)===hash) return bytes
    if (!cos) throw Error('缺少关卡图片')
    const copy = await cos.get(hash)
    if (sum(copy)!==hash) throw Error('图片校验失败')
    save(hash,copy)
    return copy
  }
  return {get,put}
}
module.exports = {store,bucket,prepare,sum}
