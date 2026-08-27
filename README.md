# dsh-wallpaper-bg

给 DSH 聊天页面装上 **Wallpaper Engine（小红车）视频壁纸**作为动态背景，并在页面左下角（设置按钮上方）提供一个**一键切换壁纸的面板**：

- 自动扫描小红车创意工坊目录，列出所有视频型壁纸（封面 + 标题）；
- 点一下即时切换，无需刷新或重启，选择自动记住（重启后保持）；
- 界面底色全透明 + 可读性遮罩（文字投影、左侧深色带），模态窗口保持实底；
- 场景型壁纸（需要 WE 引擎渲染）会在列表中置灰提示，浏览器无法播放；
- 附带「随机换一张」按钮。

## 安装

```sh
dsh plugin --profile web add dsh-wallpaper-bg
```

其他安装方式（任选其一）：

```sh
# 本地文件夹 / zip 解压后的目录
dsh plugin --profile web add D:/path/to/dsh-wallpaper-bg

# git 仓库
dsh plugin --profile web add git+https://github.com/yyhtxdy/dsh-wallpaper-bg.git
```

安装后**重启服务**（关掉重启，或客户端托盘 → 重启服务），刷新页面即可看到左下角的换壁纸按钮。

> ⚠️ 如果你之前手工往 `cordis.patch.yml` 里加过同名功能的行（id 为 `wallpaper-bg` 或 `dsh-wallpaper-bg`），先删掉那一行，否则路由会冲突。

## 配置（全部可选）

配置文件位置：`<DSH_HOME 或 ~>/.dsh/wallpaper-bg/config.json`（没有就自动按默认跑，无需创建）：

```json
{
  "workshop": "D:/SteamLibrary/steamapps/workshop/content/431960",
  "icon": "C:/Users/你/Pictures/my-icon.png",
  "video": "C:/Users/你/Videos/single.mp4"
}
```

| 字段 | 作用 |
| --- | --- |
| `workshop` | 工坊目录覆盖。**Windows 上通常不用填**——插件会读注册表 + `libraryfolders.vdf` 自动找到所有 Steam 库；找不到或非 Windows 时填这个 |
| `icon` | 换壁纸按钮的脸（建议正方形图片）。不填则使用默认渐变 + 🎨 图标 |
| `video` | 没有任何工坊视频时，单独指定一个本地视频文件作为背景 |

`id` 字段由选择面板自动写入，不要手动改。

## 常见问题

- **列表为空**：检查 `workshop` 配置是否指向 `…/workshop/content/431960`，或工坊里还没有视频型壁纸（场景型不可用）。
- **按钮不出现**：刷新页面；若页面不是从本服务加载（file:// 等），按钮会退化为左下角悬浮样式。
- **只想当纯背景不要按钮**：改源码删掉注入脚本，或提 issue。

## License

MIT
