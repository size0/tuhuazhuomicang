# 图画捉迷藏怀旧

微信原生 Canvas 找物小游戏。5 个场景共 56 件藏物，带新手练习、双指缩放、进度续玩、好友排行、文字线索、定位和广告奖励。详见[试玩说明](./试玩说明.md)。

## 微信开发者工具

直接导入 [minigame](./minigame) 目录。关卡数据和图片都随包提供，无需运行后台就能玩。

- 用自己的项目运行时，请替换 `project.config.json` 中的 AppID 和 `js/settings.js` 中的 `apiBase`。仅本地体验可将 `apiBase` 设为空字符串。
- 在小程序管理后台配置对应 HTTPS 站点为 request 合法域名。启动和返回首页时拉取已发布的关卡配置，15 秒内不重复请求。进行中的关卡保留原配置，返回首页或下一次进入关卡时应用更新。断网时沿用有效缓存或包内数据。
- 微信好友榜按通关数降序，同分按各关最佳用时之和升序。需在手机微信中验证隐私授权、开放数据域和真实成绩同步。
- 横幅和激励视频默认关闭。激励视频只在玩家主动选择并完整观看后奖励本关 3 次定位。每关初始免费 1 次，文字提示始终免费。

## 管理后台

登录后可以查看最近七天的开始、通关、定位与视频奖励次数，编辑现有地图的关名、线索和点击范围，管理两个广告位。点击画面移动选框，拖动重新框选。新图片及关卡数量的变更需更新游戏包。匿名计数可能受断网和重玩影响，不能用于广告结算。

保存草稿后可继续编辑或丢弃。点击「发布到小游戏」时同时更新关卡和广告配置，只影响已接入该接口的客户端。微信版本上传、审核和发布需单独操作。

### 本地启动

使用自带 `node:sqlite` 的 Node.js 22.13+，无需安装第三方包。在项目根目录执行以下 PowerShell 命令。开发口令仅显示在本机终端，请勿将它用于生产环境。

```powershell
$env:ORIGIN = 'http://127.0.0.1:4216'
$env:PORT = '4216'
$env:DATA_DIR = (New-Item -ItemType Directory -Force -Path './tmp/dev').FullName
$env:ADMIN_TOKEN_SHA256 = node -e "const c=require('node:crypto'),p=c.randomBytes(24).toString('hex'); console.error('Local password',p); console.log(c.createHash('sha256').update(p).digest('hex'))"
node admin/server.cjs
```

打开 [本地后台](http://127.0.0.1:4216/huabao/)。本地数据库与线上相互独立。运行 `node build.cjs` 可从 [levels](./levels) 生成包内关卡，已有后台数据库需单独维护。

### 自有服务器

[部署示例](./admin/deploy) 包含 systemd 服务和 Nginx 反代片段。服务只监听回环地址，需代理整个 `/huabao/` 路径。保留 `admin/`、`minigame/assets/` 和 `minigame/js/` 的相对目录结构。配置文件放在站点目录外，仅由服务管理器读取。

| 环境变量 | 用途 |
| --- | --- |
| `ORIGIN` | HTTPS 站点源，含协议和域名，不含路径和末尾斜杠 |
| `ADMIN_TOKEN_SHA256` | 至少 24 字节随机生成的初始登录口令的 SHA-256 小写十六进制摘要 |
| `SETUP_SHA256`、`SETUP_EXPIRES_MS` | 可选。一次性设置链接的随机令牌摘要及到期 Unix 毫秒时间戳 |
| `DATA_DIR`、`PORT` | 数据库目录与本机端口，由服务单元提供 |

如启用首次设密，使用独立的 32 字节随机数编码为 64 位小写十六进制字符串，对该字符串取 SHA-256 摘要。将令牌放在仅交付给管理员的 `/huabao/#setup=<令牌>` 链接中。设密成功后，原始口令、设置链接和旧会话立即失效。管理员密码使用随机盐和 scrypt 存储。请备份 SQLite 数据库，避免提交凭据、设置链接、运行数据或微信私有配置。
