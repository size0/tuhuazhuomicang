const {apiBase} = require('./settings')

// 只从既有业务域名读取图片。按内容摘要命名，替换原画不会命中旧图。
module.exports = function mapCache(wx) {
  const pending = new Map()
  let fs,dir
  try {
    fs = wx.getFileSystemManager()
    dir = wx.env.USER_DATA_PATH+'/huabao-maps'
    try { fs.accessSync(dir) } catch (_) { fs.mkdirSync(dir,true) }
  } catch (_) { fs = null }
  const filename = key=>dir+'/'+key+'.png'
  function remove(key) {
    if (fs) try { fs.unlinkSync(filename(key)) } catch (_) {}
  }
  function trim(keep) {
    if (!fs) return
    try {
      const files = fs.readdirSync(dir).filter(n=>/^[a-f0-9]{64}\.png$/.test(n)).map(n=>{
        const path = dir+'/'+n, stat = fs.statSync(path)
        return {path,size:stat.size,time:stat.lastAccessedTime||stat.lastModifiedTime||0}
      })
      let size = files.reduce((a,f)=>a+f.size,0)
      for (const f of files.sort((a,b)=>a.time-b.time)) {
        if (size<=24*1024*1024) break
        if (keep.includes(f.path)) continue
        fs.unlinkSync(f.path)
        size-=f.size
      }
    } catch (_) {}
  }
  function fetchImage(key) {
    const url = apiBase+'art/'+key+'.png'
    if (!fs || !wx.request) return Promise.resolve(url)
    const filePath = filename(key)
    try { fs.accessSync(filePath); return Promise.resolve(filePath) } catch (_) {}
    if (pending.has(key)) return pending.get(key)
    const job = new Promise((resolve,reject)=>{
      wx.request({url,method:'GET',responseType:'arraybuffer',timeout:15000,fail:reject,
        success(res) {
          if (res.statusCode!==200 || !res.data || res.data.byteLength>5242880 || new Uint8Array(res.data)[0]!==137)
            return reject(Error('图片载入失败'))
          try {
            fs.writeFileSync(filePath,res.data)
            resolve(filePath)
          } catch (_) { remove(key); resolve(url) }
        }
      })
    })
    pending.set(key,job)
    const clear = ()=>pending.delete(key)
    job.then(clear,clear)
    return job
  }
  function pages(level) {
    const {board,icons} = level.art
    return Promise.all([fetchImage(board),fetchImage(icons)]).then(([a,b])=>[[level.page,a,board],[level.page+1,b,icons]])
  }
  function prefetch(current,next) {
    if (!fs) return
    const keep = []
    for (const m of [current,next]) if (m && m.art) keep.push(filename(m.art.board),filename(m.art.icons))
    trim(keep)
    if (next && next.art) pages(next).catch(()=>{})
  }
  return {pages,remove,prefetch}
}
