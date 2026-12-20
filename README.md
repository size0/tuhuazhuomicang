# 图画捉迷藏

目前可在本机试玩三关。每关 8 件藏物，300 秒，3 次提示。

| 关卡 | 试玩 | 资源目录 |
| --- | --- | --- |
| 1. 林间野餐 | [打开第一关](http://127.0.0.1:4173/) | `levels/level_0001_woodland_picnic/` |
| 2. 雨天跳蚤市场 | [打开第二关](http://127.0.0.1:4173/?level=level_0002) | `levels/level_0002_rainy_market/` |
| 3. 深海沉船 | [打开第三关](http://127.0.0.1:4173/?level=level_0003) | `levels/level_0003_shipwreck/` |

## 开始试玩

在此目录运行 `npm run serve`，然后打开 http://127.0.0.1:4173 。也可双击「启动试玩.cmd」。当前电脑已具备 Node.js；浏览器直接双击 HTML 会受到 JSON 读取限制，请使用本地服务。

在页面顶部切换关卡。点击「开始寻找」，按页面清单找齐 8 件物品。支持放大、拖动、双指缩放、已找到标记、提示、计时、重新开始和导出试玩记录。切关后从头计时，答案图在桌面左栏或该关的资源目录。

## 交付文件

各关目录使用相同的文件结构。

| 文件 | 用途 |
| --- | --- |
| `source/scene_master.svg` | 唯一母版：内嵌底图、局部重绘素材、8 个可切换目标层及 JSON 元数据 |
| `source/scene_base.png` | AI 生成的原始黑白线稿底图留档，1086 × 1448 |
| `source/generation_notes.md` | 生成方式、最终提示词、制作说明 |
| `source/context_edit.png` | AI 借形编辑留档，母版引用选定的 8 个局部区域 |
| `export/player.png` | 玩家图，1536 × 2048 |
| `export/base_no_hidden.png` | 从母版关闭目标层导出的底图，1536 × 2048 |
| `export/answer_overlay.png` | 黑白虚线轮廓及 1—8 编号答案，1536 × 2048 |
| `export/thumb.png` | 缩略图，384 × 512 |
| `export/icons/` | 从母版内参考轮廓层提取的 8 个清单图标，场景中允许旋转和借形变形 |
| `data/level.json` | 关卡配置和全部多边形答案，坐标相对值 0—1 |
| `data/targets.json` | 目标清单 |
| `qa/export_manifest.json` | 导出文件 SHA-256 校验 |
| `qa/review_result.json` | 自动检查结果与真人试玩状态 |
| `qa/test_notes.md` | 试玩记录模板及验收边界 |

每关的答案编号与该关 JSON 的 `targets` 顺序一致。

## 母版编辑和重新导出

母版采用内嵌栅格底图和 8 个可独立控制的局部裁剪层。可用浏览器预览，用 SVG 编辑器调整图层与裁剪。放大导出的尺寸为 1536 × 2048，底图的原生尺寸为 1086 × 1448。

以后只编辑 `scene_master.svg`。其中 `<metadata id="level-data">` 是数据来源；移动或改形目标时，须同步修改相应 `points`、`hint_point` 和 `art_bounds`。`points` 为实际目标命中轮廓，`art_bounds` 为包含环境衔接的局部绘制范围，两者用途不同。`icon_bounds` 对应母版内独立保留的清单轮廓参考。不要直接修改导出的 JSON，否则下一次导出会覆盖。母版内灰度滤镜确保输出没有彩色像素。

运行 `npm run export` 导出第一关，运行 `npm run export -- level_0002` 或 `npm run export -- level_0003` 导出对应关卡。每次都从对应母版生成 PNG、图标、JSON 和校验清单。导出使用本机 Chrome 和 Playwright。迁移电脑时执行 `npm install --save-dev playwright`，并准备 Chrome。Inkscape 在本机未正确读取内嵌图片，导出使用 Chrome 渲染。

`tools/create-first-level.mjs` 仅记录首次组装方法，检测到母版存在会拒绝覆盖。所有导出由 `tools/export-level.mjs` 完成。

旧版备份在 `archive/`。当前关卡入口由 `game/levels.js` 管理。新关卡先查看场景里可以借用的轮廓，再对照近期关卡的物品清单，避免反复使用同一组物品。

## 检查与验收

- `npm test`：坐标转换、多边形边缘与凹形、重复命中、非法点击、母版数据一致性。
- 保持本地服务运行，执行 `node tools/check-browser.mjs` 检查第一关，传入 `level_0002` 或 `level_0003` 检查对应关卡和切关。验证点击通关、缩放拖动、提示次数、超时、390px 布局和导出图的像素一致性。
- 检查截图在 `output/playwright/desktop.png` 和 `output/playwright/mobile.png`。
- `output/playwright/playtest-automated.json` 是自动点击产生的记录，不是真人难度测评。

尚需至少 3 位真人首次试玩，记录难点及完成时间；真机双指手势也待实机检查。当前 `enabled=false`、`random_pool=false`，不作为已验收上线关卡。
