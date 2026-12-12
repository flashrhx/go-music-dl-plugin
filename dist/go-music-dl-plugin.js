var $iEn1Z$axios = require("axios");
var $iEn1Z$cheerio = require("cheerio");
var $iEn1Z$qs = require("qs");


function $parcel$interopDefault(a) {
  return a && a.__esModule ? a.default : a;
}

function $parcel$defineInteropFlag(a) {
  Object.defineProperty(a, '__esModule', {value: true, configurable: true});
}

function $parcel$export(e, n, v, s) {
  Object.defineProperty(e, n, {get: v, set: s, enumerable: true, configurable: true});
}

$parcel$defineInteropFlag(module.exports);

$parcel$export(module.exports, "default", () => $f5bfd4ce37214f4f$export$2e2bcd8739ae039);
/**
 * MusicFree 插件：以 go-music-dl 服务端作为音源
 *
 * 原理：go-music-dl 的 Web 服务提供聚合搜索、音源解析（代理音频流）、
 * 歌词、封面等接口。本插件把这些接口包装成 MusicFree 插件协议。
 *
 * 注意（Hermes 兼容）：
 *  - 不使用 `async () => {}` 箭头函数，统一用 `async function () {}`。
 *  - 依赖均为平台无关的纯 JS 库（axios / cheerio / qs），由 MusicFree 沙箱注入。
 */ 


// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------
/** 内置默认 go-music-dl 服务端地址（已按要求固化，变量留空时自动使用） */ const $f5bfd4ce37214f4f$var$DEFAULT_SERVER_URL = "http://192.168.0.8:8080/";
/**
 * 插件自更新地址（公网可访问的 plugin.js 直链）。
 * 只有通过「网络 URL」安装、且此地址可达时，MusicFree 的自动更新才会生效。
 * 留空则不会声明更新源。把下面的地址改成你托管 plugin.js 的直链即可。
 */ const $f5bfd4ce37214f4f$var$PLUGIN_SRC_URL = "";
/** 用户变量：在 MusicFree 插件管理页填写 go-music-dl 服务端地址 */ const $f5bfd4ce37214f4f$var$userVariables = [
    {
        key: "serverUrl",
        name: "go-music-dl \u670D\u52A1\u7AEF\u5730\u5740",
        hint: "\u5DF2\u5185\u7F6E 192.168.0.8:8080\uFF0C\u7559\u7A7A\u5373\u7528\uFF1B\u6362\u5730\u5740\u65F6\u586B\u8FD9\u91CC\uFF08\u4E0D\u8981\u5E26 /music\uFF09"
    },
    {
        key: "quality",
        name: "\u9ED8\u8BA4\u97F3\u8D28",
        hint: "\u53EF\u9009\uFF1Alow / standard / high / super / auto\uFF0C\u7559\u7A7A\u5219\u81EA\u52A8"
    },
    {
        key: "sources",
        name: "\u641C\u7D22\u6E90",
        hint: "\u53EF\u9009\uFF1A\u9017\u53F7\u5206\u9694\uFF0C\u5982 netease,qq,kugou\uFF1B\u7559\u7A7A\u5219\u7531 go-music-dl \u670D\u52A1\u7AEF\u81EA\u52A8\u9009\u62E9"
    },
    {
        key: "sourceOrder",
        name: "\u97F3\u6E90\u5C55\u793A\u987A\u5E8F",
        hint: "\u53EF\u9009\uFF1A\u9017\u53F7\u5206\u9694\uFF0C\u5982 netease,qq\uFF1B\u641C\u7D22\u7ED3\u679C\u6309\u6B64\u987A\u5E8F\u5C55\u793A\uFF08\u5148 netease \u518D qq\uFF09\u3002\u7559\u7A7A\u5219\u6309\u300C\u641C\u7D22\u6E90\u300D\u7684\u987A\u5E8F\uFF1B\u518D\u7559\u7A7A\u5219\u4E0D\u6392\u5E8F"
    },
    {
        key: "nasBackup",
        name: "go-music-dl \u672C\u5730\u5907\u4EFD",
        hint: "\u64AD\u653E/\u4E0B\u8F7D\u65F6\u8BA9 go-music-dl \u670D\u52A1\u7AEF\u540C\u65F6\u628A\u6B4C\u66F2\u5B58\u5230\u5176\u672C\u5730\u76EE\u5F55\uFF08\u81EA\u52A8\u53BB\u91CD\uFF09\u3002\u9ED8\u8BA4\u5173\u95ED\uFF1B\u586B 1 \u6216 true \u624D\u5F00\u542F"
    }
];
/** 是否开启 go-music-dl 本地备份：默认关闭，只有显式填 1/true/on/yes 才开启 */ function $f5bfd4ce37214f4f$var$isNasBackupEnabled() {
    try {
        const vars = env.getUserVariables() || {};
        const raw = String(vars.nasBackup || "").trim().toLowerCase();
        return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
    } catch (e) {
        return false;
    }
}
/**
 * 取回用户变量并规范化服务地址。
 * - 去掉末尾斜杠
 * - 兼容用户把 /music 也填进去的情况
 */ function $f5bfd4ce37214f4f$var$getBase() {
    let url = "";
    try {
        const vars = env.getUserVariables() || {};
        url = String(vars.serverUrl || "").trim();
    } catch (e) {
        url = "";
    }
    if (!url) // 用户未填写时，使用内置的 go-music-dl 服务端地址（开箱即用）
    url = $f5bfd4ce37214f4f$var$DEFAULT_SERVER_URL;
    url = url.replace(/\/+$/, "");
    // 兼容自带 /music 前缀或自定义 base-path 已被包含的情况
    // 只处理恰好以 /music 结尾；自定义 base-path 用户需填到根即可
    if (/\/music$/.test(url)) url = url.replace(/\/music$/, "");
    return url;
}
/** 拼出完整的 API 地址（go-music-dl 默认路由前缀为 /music） */ function $f5bfd4ce37214f4f$var$api(path) {
    return $f5bfd4ce37214f4f$var$getBase() + "/music" + path;
}
/** go-music-dl 沙箱内 axios 默认超时 2s，这里统一放宽到 30s */ const $f5bfd4ce37214f4f$var$REQUEST_TIMEOUT = 30000;
/**
 * 歌单 / 专辑搜索专用超时。
 * go-music-dl 默认会对「所有支持歌单/专辑的源」并发搜索，某些源（酷我/咪咕等）
 * 经常无响应，会把整个请求拖到 100 秒以上。插件侧放宽到 45s，
 * 并通过 FAST_SOURCES 尽量只让快源参与，避免触发这个服务端缺陷。
 */ const $f5bfd4ce37214f4f$var$COLLECTION_TIMEOUT = 45000;
/**
 * 歌单/专辑搜索的默认「快源」。当用户未配置 sources 时，用这些源代替全源搜索，
 * 显著降低超时概率。仅用于 type=playlist/album，不影响歌曲搜索。
 */ const $f5bfd4ce37214f4f$var$FAST_COLLECTION_SOURCES = [
    "netease",
    "qq"
];
/** 统一的 GET：返回文本（搜索结果是 HTML），带超时和兼容头 */ async function $f5bfd4ce37214f4f$var$getText(path, params, timeoutMs) {
    const config = {
        timeout: timeoutMs && timeoutMs > 0 ? timeoutMs : $f5bfd4ce37214f4f$var$REQUEST_TIMEOUT,
        headers: {
            "X-Requested-With": "XMLHttpRequest"
        }
    };
    if (params) {
        config.params = params;
        config.paramsSerializer = function(p) {
            return (0, ($parcel$interopDefault($iEn1Z$qs))).stringify(p, {
                arrayFormat: "repeat",
                encodeValuesOnly: true
            });
        };
    }
    const resp = await (0, ($parcel$interopDefault($iEn1Z$axios))).get($f5bfd4ce37214f4f$var$api(path), config);
    return typeof resp.data === "string" ? resp.data : JSON.stringify(resp.data || "");
}
/** 统一的 GET：返回解析后的 JSON */ async function $f5bfd4ce37214f4f$var$getJson(path, params) {
    const config = {
        timeout: $f5bfd4ce37214f4f$var$REQUEST_TIMEOUT,
        headers: {
            "X-Requested-With": "XMLHttpRequest"
        }
    };
    if (params) {
        config.params = params;
        config.paramsSerializer = function(p) {
            return (0, ($parcel$interopDefault($iEn1Z$qs))).stringify(p, {
                arrayFormat: "repeat",
                encodeValuesOnly: true
            });
        };
    }
    const resp = await (0, ($parcel$interopDefault($iEn1Z$axios))).get($f5bfd4ce37214f4f$var$api(path), config);
    return resp.data;
}
/** 读取音质配置 */ function $f5bfd4ce37214f4f$var$getQuality() {
    try {
        const vars = env.getUserVariables() || {};
        return String(vars.quality || "").trim();
    } catch (e) {
        return "";
    }
}
/** 读取搜索源配置，返回数组；留空返回 []（让 go-music-dl 服务端用默认源） */ function $f5bfd4ce37214f4f$var$getSources() {
    try {
        const vars = env.getUserVariables() || {};
        const raw = String(vars.sources || "").trim();
        if (!raw) return [];
        return raw.split(/[,，\s]+/).map(function(s) {
            return s.trim();
        }).filter(Boolean);
    } catch (e) {
        return [];
    }
}
/**
 * 读取「音源展示顺序」配置。
 * 优先级：sourceOrder 变量 > sources 变量的顺序 > []（不排序）。
 * 这样用户只需在「搜索源」里按想要的顺序填（如 netease,qq），即可同时决定搜哪些源和展示顺序；
 * 若想搜全部源但指定顺序，则单独填 sourceOrder 即可。
 */ function $f5bfd4ce37214f4f$var$getSourceOrder() {
    try {
        const vars = env.getUserVariables() || {};
        const raw = String(vars.sourceOrder || "").trim();
        if (raw) return raw.split(/[,，\s]+/).map(function(s) {
            return s.trim().toLowerCase();
        }).filter(Boolean);
    } catch (e) {
    // 变量读取失败时退回 sources 顺序
    }
    return $f5bfd4ce37214f4f$var$getSources().map(function(s) {
        return s.trim().toLowerCase();
    });
}
/**
 * 按音源顺序对结果做稳定排序。
 * go-music-dl 服务端是并发搜索、按完成先后 append 结果，顺序不可控；
 * 这里在插件端按用户指定顺序重排。未列出的音源排在最后，同组内保持原相对顺序。
 * 使用「装饰-排序-去装饰」而非依赖引擎的稳定排序，兼容 Hermes。
 */ function $f5bfd4ce37214f4f$var$sortBySourceOrder(items, getSource, order) {
    if (!order || order.length === 0) return items;
    const rank = {};
    for(let i = 0; i < order.length; i++)rank[order[i]] = i;
    const unknown = order.length;
    return items.map(function(item, index) {
        const src = String(getSource(item) || "").trim().toLowerCase();
        const r = Object.prototype.hasOwnProperty.call(rank, src) ? rank[src] : unknown;
        return {
            item: item,
            index: index,
            rank: r
        };
    }).sort(function(a, b) {
        if (a.rank !== b.rank) return a.rank - b.rank;
        return a.index - b.index;
    }).map(function(wrapped) {
        return wrapped.item;
    });
}
/** 把 MusicFree 的音质键映射到 go-music-dl 的 quality 值 */ function $f5bfd4ce37214f4f$var$mapQuality(q) {
    if (q) switch(q){
        case "low":
            return "low";
        case "standard":
            return "standard";
        case "high":
            return "high";
        case "super":
            return "super";
        default:
            break;
    }
    const configured = $f5bfd4ce37214f4f$var$getQuality();
    return configured || "auto";
}
// ---------------------------------------------------------------------------
// HTML 解析工具
// ---------------------------------------------------------------------------
/** 对歌曲 data-extra 做安全 JSON 解析 */ function $f5bfd4ce37214f4f$var$parseExtra(raw) {
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
        return {};
    }
}
/** 从搜索/详情 HTML 中解析歌曲列表（对应 li.song-card） */ function $f5bfd4ce37214f4f$var$parseSongs(html) {
    const $ = $iEn1Z$cheerio.load(html);
    const songs = [];
    $("li.song-card").each(function(_i, el) {
        const node = $(el);
        const id = node.attr("data-id") || "";
        const rawExtra = node.attr("data-extra") || "";
        const duration = Number(node.attr("data-duration") || 0);
        const item = {
            id: id,
            title: node.attr("data-name") || "",
            artist: node.attr("data-artist") || "\u672A\u77E5\u6B4C\u624B",
            album: node.attr("data-album") || undefined,
            artwork: node.attr("data-cover") || undefined,
            // 透传字段：getMediaSource / getLyric 依赖这些定位音源
            nasSource: node.attr("data-source") || "",
            nasExtra: $f5bfd4ce37214f4f$var$parseExtra(rawExtra)
        };
        if (duration > 0) item.duration = duration;
        songs.push(item);
    });
    return songs;
}
/** 解析分页信息：从“当前第 X / Y 页”文本判断是否到最后一页 */ function $f5bfd4ce37214f4f$var$isLastPage(html, page) {
    const $ = $iEn1Z$cheerio.load(html);
    const text = $(".page-summary").first().text() || "";
    const match = text.match(/当前第\s*\d+\s*\/\s*(\d+)\s*页/);
    if (match) {
        const total = parseInt(match[1], 10);
        return !total || page >= total;
    }
    // 没有分页文本：以是否有结果为准
    return true;
}
/** 解析歌单/专辑卡片（对应 .playlist-card 内的导入按钮 data 属性） */ function $f5bfd4ce37214f4f$var$parsePlaylists(html) {
    const $ = $iEn1Z$cheerio.load(html);
    const list = [];
    $(".playlist-card").each(function(_i, el) {
        const card = $(el);
        // 导入按钮携带了最完整的字段
        const btn = card.find("button[data-external-id]").first();
        const id = btn.attr("data-external-id") || card.attr("data-id") || "";
        const name = btn.attr("data-name") || card.find(".playlist-title").text().trim() || "";
        const source = btn.attr("data-source") || "";
        const contentType = btn.attr("data-content-type") || "";
        const item = {
            id: id,
            title: name.trim(),
            artist: btn.attr("data-creator") || "",
            artwork: btn.attr("data-cover") || card.find(".playlist-cover img").attr("src") || "",
            description: btn.attr("data-description") || "",
            // 透传字段
            nasSource: source,
            nasLink: btn.attr("data-link") || "",
            nasContentType: contentType,
            nasTrackCount: Number(btn.attr("data-track-count") || 0)
        };
        list.push(item);
    });
    return list;
}
// ---------------------------------------------------------------------------
// 插件方法
// ---------------------------------------------------------------------------
/**
 * 搜索。go-music-dl 的 /search 支持 type=song / playlist / album，
 * 返回服务端渲染的 HTML，这里解析出标准媒体项。
 */ async function $f5bfd4ce37214f4f$var$search(query, page, type) {
    const p = page && page > 0 ? page : 1;
    let sources = $f5bfd4ce37214f4f$var$getSources();
    // 归一化搜索类型：
    //  - MusicFree 各版本可能传 music/song、playlist/sheet、album
    //  - go-music-dl 只认 song / playlist / album
    let dlType = type;
    if (dlType === "music" || dlType === "song" || dlType === "lyric") dlType = "song";
    if (dlType === "sheet") dlType = "playlist";
    if (dlType !== "song" && dlType !== "playlist" && dlType !== "album") dlType = "song";
    const isCollection = dlType === "album" || dlType === "playlist";
    // 歌单/专辑搜索：用户没配源时，用快源代替「全源」，否则某些源无响应会拖垮请求
    if (isCollection && sources.length === 0) sources = $f5bfd4ce37214f4f$var$FAST_COLLECTION_SOURCES.slice();
    const params = {
        q: query,
        type: dlType,
        page: p,
        page_size: 30,
        sources_present: sources.length > 0 ? "1" : "0"
    };
    if (sources.length > 0) params.sources = sources;
    // 搜索失败（尤其超时）时不再向外抛异常——抛异常会让 MusicFree 显示「加载失败」。
    // 返回空列表 + isEnd，让界面正常显示「无结果」。
    let html;
    try {
        html = await $f5bfd4ce37214f4f$var$getText("/search", params, isCollection ? $f5bfd4ce37214f4f$var$COLLECTION_TIMEOUT : $f5bfd4ce37214f4f$var$REQUEST_TIMEOUT);
    } catch (e) {
        return {
            isEnd: true,
            data: []
        };
    }
    // 音源展示顺序：用户配置优先；歌单/专辑未配置时用快源顺序（netease,qq）兜底
    let order = $f5bfd4ce37214f4f$var$getSourceOrder();
    if (isCollection && order.length === 0) order = $f5bfd4ce37214f4f$var$FAST_COLLECTION_SOURCES.slice();
    if (isCollection) return {
        isEnd: $f5bfd4ce37214f4f$var$isLastPage(html, p),
        data: $f5bfd4ce37214f4f$var$sortBySourceOrder($f5bfd4ce37214f4f$var$parsePlaylists(html), function(x) {
            return x.nasSource;
        }, order)
    };
    // 默认按歌曲处理
    return {
        isEnd: $f5bfd4ce37214f4f$var$isLastPage(html, p),
        data: $f5bfd4ce37214f4f$var$sortBySourceOrder($f5bfd4ce37214f4f$var$parseSongs(html), function(x) {
            return x.nasSource;
        }, order)
    };
}
/**
 * 获取实际播放地址。
 * go-music-dl 的 /download?stream=1 会把真实音源解析后以音频字节流代理转发，
 * 支持 Range 拖动，且试听无需登录——直接把它作为播放 URL 返回即可。
 */ /** 已在本次会话中触发过 go-music-dl 本地备份的歌曲，避免播放/下载反复请求（服务端也会去重，这里是前置减负） */ const $f5bfd4ce37214f4f$var$backupTriggered = new Set();
/**
 * 后台触发 go-music-dl 本地备份：调 /download?save_local=1，让服务端把歌曲存到
 * 其配置好的下载目录。服务端自带 SQLite 去重，重复请求会 skipped 不会重复存。
 * - 不阻塞 getMediaSource 返回播放地址；失败静默，绝不影响播放/下载。
 * - 请求不带 stream=1、不带 Range 头，否则 save_local 不生效。
 */ function $f5bfd4ce37214f4f$var$triggerNasBackup(baseParams) {
    if (!$f5bfd4ce37214f4f$var$isNasBackupEnabled()) return;
    const key = (baseParams.source || "") + "|" + (baseParams.id || "");
    if ($f5bfd4ce37214f4f$var$backupTriggered.has(key)) return;
    $f5bfd4ce37214f4f$var$backupTriggered.add(key);
    const p = {
        ...baseParams
    };
    delete p.stream; // save_local 要求 !streamPlayback
    p.save_local = "1";
    const url = $f5bfd4ce37214f4f$var$api("/download") + "?" + (0, ($parcel$interopDefault($iEn1Z$qs))).stringify(p, {
        encodeValuesOnly: true
    });
    // go-music-dl 的 save_local 写保护要求：必须是 POST + X-Requested-With 头，
    // 否则会被 405/403 拒绝（GET 一律 405）。参数仍走 query，服务端从 c.Query 读取。
    // 发后不理：用 Promise 链吞掉所有异常，避免影响主流程
    (0, ($parcel$interopDefault($iEn1Z$axios))).post(url, undefined, {
        timeout: 120000,
        headers: {
            "X-Requested-With": "XMLHttpRequest"
        }
    }).then(function() {}, function() {
        $f5bfd4ce37214f4f$var$backupTriggered.delete(key); /* 失败则移除标记，下次可重试 */ 
    });
}
async function $f5bfd4ce37214f4f$var$getMediaSource(musicItem, quality) {
    const source = musicItem.nasSource || "";
    const extra = musicItem.nasExtra || {};
    const params = {
        id: String(musicItem.id || ""),
        source: source,
        name: String(musicItem.title || ""),
        artist: String(musicItem.artist || ""),
        stream: "1"
    };
    if (musicItem.album) params.album = String(musicItem.album);
    if (musicItem.artwork) params.cover = String(musicItem.artwork);
    if (extra && Object.keys(extra).length > 0) params.extra = JSON.stringify(extra);
    const q = $f5bfd4ce37214f4f$var$mapQuality(quality);
    if (q && q !== "auto") params.quality = q;
    // 触发 go-music-dl 本地备份（后台、带去重、失败静默），不影响播放地址返回
    $f5bfd4ce37214f4f$var$triggerNasBackup(params);
    const url = $f5bfd4ce37214f4f$var$api("/download") + "?" + (0, ($parcel$interopDefault($iEn1Z$qs))).stringify(params, {
        encodeValuesOnly: true
    });
    return {
        url: url,
        quality: quality || undefined,
        // 音源链接较长时效，缓存 10 分钟即可
        maxAge: 600
    };
}
/** 补全歌曲信息（封面、时长等），失败返回 null 让宿主用已有数据 */ async function $f5bfd4ce37214f4f$var$getMusicInfo(musicBase) {
    try {
        const params = {
            id: String(musicBase.id || ""),
            source: String(musicBase.nasSource || ""),
            name: String(musicBase.title || ""),
            artist: String(musicBase.artist || "")
        };
        const data = await $f5bfd4ce37214f4f$var$getJson("/inspect", params);
        if (!data || data.valid === false) return null;
        const result = {};
        if (data.bitrate) result.bitrate = data.bitrate;
        if (data.size) result.size = data.size;
        return Object.keys(result).length > 0 ? result : null;
    } catch (e) {
        return null;
    }
}
/** 获取歌词：go-music-dl 的 /lyric 直接返回 LRC 文本 */ /**
 * 把逐字（karaoke）LRC 压成整句（line）LRC。
 * 逐字歌词形如：[00:00.00]我[00:00.30]爱[00:00.60]你
 * 只保留每行第一个时间戳，去掉后续时间戳，避免 MusicFree 逐字蹦字。
 */ function $f5bfd4ce37214f4f$var$toLineLrc(raw) {
    const tsRe = /\[\d{1,2}:\d{1,2}\.\d{1,3}\]/g;
    return raw.split("\n").map(function(line) {
        const matches = line.match(tsRe);
        if (!matches || matches.length <= 1) return line;
        // 从第二个时间戳起全部移除
        let cleaned = line;
        for(let i = 1; i < matches.length; i++)cleaned = cleaned.replace(matches[i], "");
        return cleaned;
    }).join("\n");
}
async function $f5bfd4ce37214f4f$var$getLyric(musicItem) {
    const params = {
        id: String(musicItem.id || ""),
        source: String(musicItem.nasSource || ""),
        name: String(musicItem.title || ""),
        artist: String(musicItem.artist || ""),
        album: String(musicItem.album || ""),
        // 请求整句歌词：服务端会剥离逐字时间戳；兼容老版本见下方 toLineLrc 兜底
        format: "line"
    };
    if (musicItem.nasExtra && Object.keys(musicItem.nasExtra).length > 0) params.extra = JSON.stringify(musicItem.nasExtra);
    const text = await $f5bfd4ce37214f4f$var$getText("/lyric", params);
    if (!text || /纯音乐|无歌词/.test(text) && text.length < 40) return {
        rawLrc: ""
    };
    return {
        rawLrc: $f5bfd4ce37214f4f$var$toLineLrc(text)
    };
}
/** 获取专辑详情（曲目分页） */ async function $f5bfd4ce37214f4f$var$getAlbumInfo(albumItem, page) {
    const p = page && page > 0 ? page : 1;
    const params = {
        id: String(albumItem.id || ""),
        source: String(albumItem.nasSource || ""),
        page: p,
        page_size: 30
    };
    if (albumItem.nasLink) params.link = albumItem.nasLink;
    const html = await $f5bfd4ce37214f4f$var$getText("/album", params);
    return {
        isEnd: $f5bfd4ce37214f4f$var$isLastPage(html, p),
        musicList: $f5bfd4ce37214f4f$var$parseSongs(html)
    };
}
/** 获取歌单详情（曲目分页）——同时提供新旧两个函数名 */ async function $f5bfd4ce37214f4f$var$getPlaylistInfo(playlistItem, page) {
    const p = page && page > 0 ? page : 1;
    const params = {
        id: String(playlistItem.id || ""),
        source: String(playlistItem.nasSource || ""),
        page: p,
        page_size: 30
    };
    if (playlistItem.nasLink) params.link = playlistItem.nasLink;
    const html = await $f5bfd4ce37214f4f$var$getText("/playlist", params);
    return {
        isEnd: $f5bfd4ce37214f4f$var$isLastPage(html, p),
        musicList: $f5bfd4ce37214f4f$var$parseSongs(html)
    };
}
/** 获取榜单列表：解析首页榜单 tab 的 .toplist-card 链接 */ async function $f5bfd4ce37214f4f$var$getTopLists() {
    const html = await $f5bfd4ce37214f4f$var$getText("/toplists");
    const $ = $iEn1Z$cheerio.load(html);
    const groups = [];
    $(".toplist-panel").each(function(_i, panel) {
        const data = [];
        $(panel).find("a.toplist-card").each(function(_j, el) {
            const node = $(el);
            const href = node.attr("href") || "";
            const title = node.find(".toplist-title").text().trim();
            if (!href || !title) return;
            // href 形如 /music/toplist_songs?source=netease&toplist_id=1&...
            // 用 qs 解析（沙箱只注入 URL，不保证 URLSearchParams 全局可用）
            const qIndex = href.indexOf("?");
            const parsed = (0, ($parcel$interopDefault($iEn1Z$qs))).parse(qIndex >= 0 ? href.slice(qIndex + 1) : "");
            const source = String(parsed.source || "");
            const toplistId = String(parsed.toplist_id || "");
            const cover = String(parsed.cover || "") || node.find(".toplist-cover img").attr("src") || "";
            data.push({
                id: toplistId || title,
                title: title,
                artist: source,
                artwork: cover,
                nasSource: source,
                nasTopListId: toplistId,
                // 透传原始查询串，供 getTopListDetail 复用
                nasQuery: href.indexOf("?") >= 0 ? href.slice(href.indexOf("?") + 1) : ""
            });
        });
        if (data.length > 0) groups.push({
            title: $(panel).attr("data-title") || "\u6392\u884C\u699C",
            data: data
        });
    });
    // 兜底：若面板结构变化，抓所有 toplist-card
    if (groups.length === 0) {
        const data = [];
        $("a.toplist-card").each(function(_i, el) {
            const node = $(el);
            const href = node.attr("href") || "";
            const title = node.find(".toplist-title").text().trim();
            if (!href || !title) return;
            const qIndex = href.indexOf("?");
            const parsed = (0, ($parcel$interopDefault($iEn1Z$qs))).parse(qIndex >= 0 ? href.slice(qIndex + 1) : "");
            data.push({
                id: String(parsed.toplist_id || "") || title,
                title: title,
                artist: String(parsed.source || ""),
                artwork: String(parsed.cover || "") || node.find(".toplist-cover img").attr("src") || "",
                nasSource: String(parsed.source || ""),
                nasTopListId: String(parsed.toplist_id || ""),
                nasQuery: qIndex >= 0 ? href.slice(qIndex + 1) : ""
            });
        });
        if (data.length > 0) groups.push({
            title: "\u6392\u884C\u699C",
            data: data
        });
    }
    return groups;
}
/** 获取榜单详情（曲目分页） */ async function $f5bfd4ce37214f4f$var$getTopListDetail(topListItem, page) {
    const p = page && page > 0 ? page : 1;
    const params = {};
    // 还原榜单页透传的查询参数
    const query = String(topListItem.nasQuery || "");
    if (query) query.split("&").forEach(function(pair) {
        const idx = pair.indexOf("=");
        if (idx > 0) {
            const key = decodeURIComponent(pair.slice(0, idx));
            const value = decodeURIComponent(pair.slice(idx + 1));
            if (key && !(key in params)) params[key] = value;
        }
    });
    if (!params.source && topListItem.nasSource) params.source = topListItem.nasSource;
    if (!params.toplist_id && topListItem.nasTopListId) params.toplist_id = topListItem.nasTopListId;
    params.page = p;
    params.page_size = 30;
    const html = await $f5bfd4ce37214f4f$var$getText("/toplist_songs", params);
    return {
        isEnd: $f5bfd4ce37214f4f$var$isLastPage(html, p),
        musicList: $f5bfd4ce37214f4f$var$parseSongs(html)
    };
}
/** 导入单曲：go-music-dl 的 /search?q=链接 支持链接解析 */ async function $f5bfd4ce37214f4f$var$importMusicItem(urlLike) {
    const html = await $f5bfd4ce37214f4f$var$getText("/search", {
        q: urlLike,
        type: "song",
        sources_present: "0",
        page: 1,
        page_size: 30
    });
    const songs = $f5bfd4ce37214f4f$var$parseSongs(html);
    return songs.length > 0 ? songs[0] : null;
}
/** 导入歌单/专辑：链接解析后展开为歌曲列表，同时提供新旧函数名 */ async function $f5bfd4ce37214f4f$var$importPlaylist(urlLike) {
    const isAlbum = /album|专辑/i.test(urlLike);
    const html = await $f5bfd4ce37214f4f$var$getText("/search", {
        q: urlLike,
        type: isAlbum ? "album" : "song",
        sources_present: "0",
        page: 1,
        page_size: 200
    });
    let songs = $f5bfd4ce37214f4f$var$parseSongs(html);
    if (songs.length === 0 && isAlbum) {
        // 专辑链接先解析为专辑卡片，再取详情
        const albums = $f5bfd4ce37214f4f$var$parsePlaylists(html);
        if (albums.length > 0) {
            const detail = await $f5bfd4ce37214f4f$var$getAlbumInfo(albums[0], 1);
            songs = detail.musicList || [];
        }
    }
    return songs;
}
// ---------------------------------------------------------------------------
// 插件实例
// ---------------------------------------------------------------------------
const $f5bfd4ce37214f4f$var$pluginInstance = {
    platform: "\u6211\u7684\u97F3\u6E90",
    // 每次修改代码后必须递增版本号，否则 MusicFree 判定「已是最新」不会更新
    version: "1.0.7",
    author: "\u81EA\u5EFA",
    description: "\u8FDE\u63A5\u81EA\u5EFA\u7684 go-music-dl \u670D\u52A1\u7AEF\u8FDB\u884C\u64AD\u653E\uFF0C\u652F\u6301\u6B4C\u66F2/\u6B4C\u5355/\u4E13\u8F91\u641C\u7D22\u3001\u5728\u7EBF\u64AD\u653E\uFF08\u97F3\u8D28\u5207\u6362\u3001\u8FDB\u5EA6\u62D6\u52A8\uFF09\u3001\u6574\u53E5\u6B4C\u8BCD\u3001\u6B4C\u5355\u4E0E\u4E13\u8F91\u8BE6\u60C5\u3001\u6392\u884C\u699C\u3001\u94FE\u63A5\u5BFC\u5165\u7B49\u529F\u80FD",
    // 声明更新源：公网 plugin.js 直链；留空则不声明
    srcUrl: $f5bfd4ce37214f4f$var$PLUGIN_SRC_URL || undefined,
    userVariables: $f5bfd4ce37214f4f$var$userVariables,
    supportedSearchType: [
        "music",
        "album",
        "playlist",
        "lyric"
    ],
    primaryKey: [
        "id",
        "nasSource"
    ],
    hints: {
        importMusicItem: [
            "\u7C98\u8D34\u6B4C\u66F2\u94FE\u63A5\uFF08\u652F\u6301 go-music-dl \u5DF2\u63A5\u5165\u7684\u5E73\u53F0\uFF09"
        ],
        importMusicSheet: [
            "\u7C98\u8D34\u6B4C\u5355\u6216\u4E13\u8F91\u94FE\u63A5"
        ]
    },
    search: $f5bfd4ce37214f4f$var$search,
    getMediaSource: $f5bfd4ce37214f4f$var$getMediaSource,
    getMusicInfo: $f5bfd4ce37214f4f$var$getMusicInfo,
    getLyric: $f5bfd4ce37214f4f$var$getLyric,
    getAlbumInfo: $f5bfd4ce37214f4f$var$getAlbumInfo,
    getPlaylistInfo: $f5bfd4ce37214f4f$var$getPlaylistInfo,
    // 兼容旧版 MusicFree 的方法名
    getMusicSheetInfo: $f5bfd4ce37214f4f$var$getPlaylistInfo,
    getTopLists: $f5bfd4ce37214f4f$var$getTopLists,
    getTopListDetail: $f5bfd4ce37214f4f$var$getTopListDetail,
    importMusicItem: $f5bfd4ce37214f4f$var$importMusicItem,
    importPlaylist: $f5bfd4ce37214f4f$var$importPlaylist,
    importMusicSheet: $f5bfd4ce37214f4f$var$importPlaylist
};
var $f5bfd4ce37214f4f$export$2e2bcd8739ae039 = $f5bfd4ce37214f4f$var$pluginInstance;


