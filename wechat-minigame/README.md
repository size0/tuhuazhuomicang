# 图画捉迷藏 · 微信小游戏

此目录是独立的微信小游戏项目。入口是 `game.js`，渲染和触摸使用微信小游戏的原生 Canvas 和 `wx` API。首版直接用 JavaScript 实现，适合目前的静态找物场景，无需 Cocos Creator 或浏览器运行时。

## 开发者工具

在微信开发者工具以「小游戏」类型打开此目录。本机已有配置，可在工具里点「编译」运行。用其他目录或账号导入时填写对应小游戏的 AppID，后端服务选择「不使用云服务」。

## 内容

- 首页「设置 → 微信登录」通过既有 CloudBase 游戏云函数确认微信身份。成功后，下次进入会重新向云端确认。本机图鉴和游玩存档继续保存在原处。

- 首次进入直接加载固定的《放学后的教室》教程。先点红框里的苹果，停留约 2.5 秒还没点中会出现手势。随后自己找其余 7 件。每找到一件后重新计时，连续约 10 秒没有找到时会指向一件尚未找到的藏品。找齐后自动进首页。教程不限时，支持退出应用后续玩。
- 首页点「开始游戏」选择入门 8 件、简单 20 件或困难 40 件。各难度独立续玩。结算显示整张地图，并用蓝框标出本局找到的藏品。「开启新一局」按当前难度生成新局。此前通关的专家地图可继续在图鉴里查看。
- 难度弹窗使用独立生成的纸框、胶带、标题、卡底及四种图标，放在 `difficulty-art/` 分包。
- 玩法说明的外框、标题、按钮和五个手绘图标随主包发放，首页就绪后提前加载。首页等标题、底饰和高清主图加载完成后一起显示。
- 首页设置和局内暂停共用「音乐」「音效」「震动」三个开关。音乐和音效各有独立的 0 至 100% 音量，调整后保存在本机。音效默认开，音乐和震动默认关。打开震动时会试震一次，亲手点中新藏品也会触发一次中档短震。背景音乐在切后台时暂停。原创音乐和音效的生成记录在 `assets/audio/licenses/audio_sources.json`。
- 游戏主画面采用 C 版。右上角显示剩余时间，新手教程不限时。底栏每次显示八格，可左右滑查看更多，点图标查看大图和名称。命中后目标淡出，其余补位。点顶部「已找到」查看完整清单，已找到的目标按命中顺序排在后面。点「提示」会直接找出一件，并保留当前缩放倍率。
- 正式关卡通关才收录地图，每个地图 ID 只计一次，图鉴缩略图每行三张。排行榜按收录的地图数排序，同数并列。教程单独计算。微信预览显示本机图鉴，浏览器联调服务可显示多人排行。
- 入门、简单、困难每局分别有 1、2、2 次容错。有效点错自动消耗 1 次，次数用完后每次扣 10 秒。缩放、拖动、长按、边框、重复点击已找到的目标和本局未抽到的固定藏品均不计为点错。教程不限时。
- 底部「容错」右上角显示剩余次数。长按「容错」、「提示」或「好友协作」可查看说明，松手自动收起。好友完成教程后可应邀同图找物，两人共用本局倒计时和容错。

## 双人协作试玩

从工作区运行 `npm --prefix coop-server ci`、`npm --prefix coop-server start`，并开着根目录的 `npm run serve`。在浏览器打开 `http://127.0.0.1:4173/wechat-minigame/tests/preview.html`，开局后点「好友协作 → 邀请好友」，复制邀请到另一个浏览器窗口即可测试。`node wechat-minigame/tests/coop-smoke.mjs` 会运行双端检查。

协作服务运行在 `xdw0.cn` 的 Ubuntu 主机上，由独立的 `picture-coop.service` 监听 `127.0.0.1:4194`。Nginx 将 `/coop` 和 `/coop/health` 转发给该服务，配置源文件在 `coop-server/self-host/`。房间存于进程内存，最长存续 45 分钟，服务重启会结束现有房间。

客户端通过 `src/coop-config.js` 中的 `wss://xdw0.cn/coop` 建立 WebSocket 连接。微信公众平台 Socket 合法域名填写 `wss://xdw0.cn`。公网双端测试使用 `PICTURE_COOP_TEST_URL=wss://xdw0.cn/coop` 和 `PICTURE_COOP_TEST_HEALTH_URL=https://xdw0.cn/coop/health`，运行 `node wechat-minigame/tests/coop-smoke.mjs`。

本地联调榜在监听本机的协作服务中通过 `PICTURE_COOP_LOCAL_RANKING=1` 启用。它汇总浏览器的通关地图 ID 并按不同地图数量排序，适合本地试玩。正式排行需要微信身份和服务端收录验证。若在其他本地端口启动新版协作服务，在试玩 URL 加 `?coopPort=端口号`。

## 源文件

| 路径 | 作用 |
| --- | --- |
| `game.js`、`game.json`、`project.config.json` | 小游戏入口和开发者工具工程配置 |
| `src/runtime.js` | 微信事件、资源加载、音效和局流程 |
| `src/draw.js` | Canvas 布局、绘制及缩放坐标 |
| `src/logic.js` | 多边形命中和倒计时 |
| `src/rounds.js` | 教程、难度、随机开局、图鉴和运行存档 |
| `src/daily.js` | 复用老街底图的藏点投影和图集索引 |
| `src/ranking.js`、`src/coop.js` | 本地联调榜与实时协作 |
| `daily/` | 按需加载的共用底图与 60 件物品图集 |
| `tutorial/` | 教室玩家图、图标图集与 ImageGen 生成的透明手势 |
| `assets/` | 首页画册装饰、离线关卡图、清单图标、音效、关卡数据 |
| `scripts/prepare-assets.mjs` | 从工作区母版和关卡数据生成离线素材 |
| `scripts/prepare-ui-c.mjs` | 将独立生成的透明元素等比转换为运行资源 |
| `scripts/prepare-feedback-audio.mjs` | 生成并编码原创音乐与音效 |
| `scripts/prepare-daily.mjs` | 从老街底图和藏点导出随机摆放素材 |

在工作区根目录运行 `npm --prefix wechat-minigame test` 可验证题量、命中坐标、计时和存档。工作区本地服务运行时，`node wechat-minigame/tests/browser-smoke.mjs` 可验证完整教程、选档、提示、图鉴、续玩和 40 件通关。重新生成素材可运行 `npm --prefix wechat-minigame run assets`，需要本机 Chrome、Playwright 和 FFmpeg。

已完成教程的浏览器可以用 `preview.html?guide=1` 打开独立的首次体验存档。
