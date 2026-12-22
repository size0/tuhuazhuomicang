'use strict'
const path = require('node:path')
const {publishSeeds} = require('./server.cjs')
const {bucket} = require('./art.cjs')
if (!process.env.DATA_DIR) throw Error('请指定 DATA_DIR')
publishSeeds(path.join(process.env.DATA_DIR,'huabao.db'),bucket()).then(ids=>{
  console.log('已发布',ids.join(','))
}).catch(err=>{
  console.error('初始化未完成',err.code || err.status || err.name)
  process.exitCode = 1
})
