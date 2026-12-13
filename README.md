# go-music-dl-plugin插件介绍

# go-music-dl 音源插件（MusicFree × go-music-dl）

一个 [MusicFree](https://github.com/maotoumao/MusicFree) 插件，把你自己部署的 [go-music-dl](https://github.com/guohuiyuan/go-music-dl) 服务变成 MusicFree 的音源。

搜索、音源解析、音频中转都由你的 go-music-dl 服务端完成，插件只负责把服务端的能力接进 MusicFree。适合已经自建了 go-music-dl、希望在手机和电脑上用统一播放器听歌的人。

## 功能

* 搜索歌曲、歌单、专辑（含分页）
* 在线播放，支持音质切换、进度拖动
* 整句歌词，显示码率/大小等歌曲信息
* 歌单详情、专辑详情（分页）
* 排行榜列表与详情
* 导入单曲 / 导入歌单 / 专辑链接
* 音源展示顺序：可让搜索结果按指定音源排列（如先网易云、再 QQ 音乐）
* go-music-dl 本地备份：可选，播放/下载时让服务端顺手把歌曲存到它的下载目录（默认关闭）

## 使用前的前提条件

**这个插件不会自己提供音乐，你必须先有一个能访问的 go-music-dl 服务端。** 没有服务端的话，插件搜不到任何东西。

### 1. 部署 go-music-dl

go-music-dl 是开源项目（AGPL-3.0），支持 Web / TUI / 桌面端，可部署在 NAS、服务器或任意主机上，这里以 **Docker** 为例：

* 项目地址：[https://github.com/guohuiyuan/go-music-dl](https://github.com/guohuiyuan/go-music-dl)
* 官方 Docker 镜像：`guohuiyuan/go-music-dl:latest`
* Web 端默认端口：`8080`，默认访问路径：`/music`（即 `http://你的IP:8080/music`）

最简单的 docker-compose：

```yaml
services:

  music-dl:
    image: guohuiyuan/go-music-dl:latest
    container_name: music-dl
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - type: bind
        source: ./data
        target: /home/appuser/data
        bind:
          create_host_path: true
    environment:
      - TZ=Asia/Shanghai
      - MUSIC_DL_REQUIRE_AUTH_FOR_LOCAL_DOWNLOAD=0
    command: [ "./music-dl", "web", "--port", "8080", "--no-browser" ]
```

启动后浏览器打开 `http://你的IP:8080/music`，能打开就说明服务端就绪。各音乐平台的 Cookie / 登录态在它的 Web 设置页里配置（VIP 音质、完整版权歌曲需要），MusicFree 端不用管。

> 更完整的部署说明（非 Docker、桌面端、Android 等）以 go-music-dl 官方 README 为准。

### 2. 关闭go-music-dl下载鉴权

如果你打算用本插件的「go-music-dl 本地备份下载」功能，需要留意服务端的一个环境变量：

| **环境变量**                                   | **作用**                      | **本插件建议**               |
| ------------------------------------------ | --------------------------- | ----------------------- |
| `MUSIC_DL_REQUIRE_AUTH_FOR_LOCAL_DOWNLOAD` | 开启后，服务端下载请求需要 Web 鉴权，所以关闭鉴权 | **保持关闭 / 不设置**（默认就是不鉴权） |

​

> 权衡：关闭鉴权意味着任何能访问该服务的人都能触发本地下载。因此**不要把 go-music-dl 直接暴露到公网**，仅在内网使用，或通过反代/VPN 访问。

​

| ![](attachment/1.webp) | ![](attachment/2.webp) | ![](attachment/3.webp) | ![](attachment/4.webp) |
| ---------------------- | ---------------------- | ---------------------- | ---------------------- |
| ![](attachment/5.webp) | ![](attachment/6.webp) | ![](attachment/7.webp) | ​                      |

​

> go-music-dl：当配置登录拥有会员VIP的平台cookie的后，可获取搜索到更高质量的音源。亲测网易的音质都不错，性价比高（会员来自88VIP送的）。

​

## 在 MusicFree 中使用

本插件运行在 [MusicFree](https://github.com/maotoumao/MusicFree) 里（桌面版和安卓版均可），需要先安装 MusicFree，再安装本插件。

### 安装插件

在 MusicFree 的「插件管理 → 安装插件」中，选择以下任一方式：

* **从网络安装（推荐）**：填入本仓库 Release 页面提供的 `go-music-dl-plugin.js` 直链；

```
https://github.com/flashrhx/go-music-dl-plugin/releases/latest/download/go-music-dl-plugin.js
```

* **从本地安装**：选择下载好的 `go-music-dl-plugin.js` 文件。

安装后在插件列表找到 **「我的音源」**，启用它，然后在搜索页就能看到它。

### 通过订阅安装（推荐，一次订阅自动更新）

如果你想**持续获得最新版本**，用订阅文件直链更省事。本仓库提供订阅文件 `dist/go-music-dl-subscription.json`。

在 MusicFree「插件管理 → 订阅设置」中添加订阅地址，之后在订阅设置里点「全部更新」即可安装/更新插件。

订阅文件里的插件地址用的是 GitHub 的**最新 Release 固定直链**：

```
https://github.com/flashrhx/go-music-dl-plugin/releases/latest/download/go-music-dl-subscription.json
```

​

### 用户变量

安装插件后，在插件设置里可填这些变量（都可以留空）：

| **变量**        | **说明**                                                             |
| ------------- | ------------------------------------------------------------------ |
| `serverUrl`   | 服务端地址，如 `http://192.168.1.10:8080`，不带 `/music`。留空用内置默认值            |
| `quality`     | 默认音质：`low` / `standard` / `high` / `super` / `auto`，留空为自动          |
| `sources`     | 搜索源，逗号分隔，如 `local,netease,qq,kugou`；留空由服务端按默认源搜索。填写顺序同时作为结果展示顺序    |
| `sourceOrder` | 结果展示顺序，如 `local,netease,qq` → 先网易云后 QQ 音乐。留空则按 `sources` 顺序；都留空不排序 |
| `nasBackup`   | go-music-dl 本地备份，**默认 0 关闭**。填 `1`  才开启                            |

> local：表示go-music-dl服务端下载的音乐库。
>
> nasBackup：默认 0 关闭，开启填 1 。开启后如下截图第4张，播放器下载同时，go-music-dl服务端也会同步下载一份。

![](attachment/8.webp)

## 插件截图

| ![](attachment/9.webp)<br/>订阅插件，自动更新 | ![](attachment/10.webp)<br/>音乐平台 排行榜 | ![](attachment/11.webp)<br/>歌曲搜索 | ![](attachment/12.webp)<br/>本地备份- 播放器下载后服务端同步备份 |
| ------------------------------------ | ------------------------------------ | -------------------------------- | ----------------------------------------------- |
| ![](attachment/13.webp)              | ![](attachment/14.webp)              | ![](attachment/15.webp)          | ![](attachment/16.webp)                         |
| ![](attachment/17.webp)              | ![](attachment/18.webp)              | ![](attachment/19.webp)          | ​                                               |

​

​
