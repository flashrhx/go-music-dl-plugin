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

import axios from "axios";
import * as cheerio from "cheerio";
import qs from "qs";

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

/** 内置默认 go-music-dl 服务端地址（已按要求固化，变量留空时自动使用） */
const DEFAULT_SERVER_URL = "http://192.168.0.8:8080/";

/**
 * 插件自更新地址（公网可访问的 plugin.js 直链）。
 * 只有通过「网络 URL」安装、且此地址可达时，MusicFree 的自动更新才会生效。
 * 留空则不会声明更新源。把下面的地址改成你托管 plugin.js 的直链即可。
 */
const PLUGIN_SRC_URL = "";

/** 用户变量：在 MusicFree 插件管理页填写 go-music-dl 服务端地址 */
const userVariables = [
  {
    key: "serverUrl",
    name: "go-music-dl 服务端地址",
    hint: "已内置 192.168.0.8:8080，留空即用；换地址时填这里（不要带 /music）",
  },
  {
    key: "quality",
    name: "默认音质",
    hint: "可选：low / standard / high / super / auto，留空则自动",
  },
  {
    key: "sources",
    name: "搜索源",
    hint: "可选：逗号分隔，如 netease,qq,kugou；留空则由 go-music-dl 服务端自动选择",
  },
  {
    key: "sourceOrder",
    name: "音源展示顺序",
    hint: "可选：逗号分隔，如 netease,qq；搜索结果按此顺序展示（先 netease 再 qq）。留空则按「搜索源」的顺序；再留空则不排序",
  },
  {
    key: "nasBackup",
    name: "go-music-dl 本地备份",
    hint: "播放/下载时让 go-music-dl 服务端同时把歌曲存到其本地目录（自动去重）。默认关闭；填 1 或 true 才开启",
  },
];

/** 是否开启 go-music-dl 本地备份：默认关闭，只有显式填 1/true/on/yes 才开启 */
function isNasBackupEnabled(): boolean {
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
 */
function getBase(): string {
  let url = "";
  try {
    const vars = env.getUserVariables() || {};
    url = String(vars.serverUrl || "").trim();
  } catch (e) {
    url = "";
  }
  if (!url) {
    // 用户未填写时，使用内置的 go-music-dl 服务端地址（开箱即用）
    url = DEFAULT_SERVER_URL;
  }
  url = url.replace(/\/+$/, "");
  // 兼容自带 /music 前缀或自定义 base-path 已被包含的情况
  // 只处理恰好以 /music 结尾；自定义 base-path 用户需填到根即可
  if (/\/music$/.test(url)) {
    url = url.replace(/\/music$/, "");
  }
  return url;
}

/** 拼出完整的 API 地址（go-music-dl 默认路由前缀为 /music） */
function api(path: string): string {
  return getBase() + "/music" + path;
}

/** go-music-dl 沙箱内 axios 默认超时 2s，这里统一放宽到 30s */
const REQUEST_TIMEOUT = 30000;

/**
 * 歌单 / 专辑搜索专用超时。
 * go-music-dl 默认会对「所有支持歌单/专辑的源」并发搜索，某些源（酷我/咪咕等）
 * 经常无响应，会把整个请求拖到 100 秒以上。插件侧放宽到 45s，
 * 并通过 FAST_SOURCES 尽量只让快源参与，避免触发这个服务端缺陷。
 */
const COLLECTION_TIMEOUT = 45000;

/**
 * 歌单/专辑搜索的默认「快源」。当用户未配置 sources 时，用这些源代替全源搜索，
 * 显著降低超时概率。仅用于 type=playlist/album，不影响歌曲搜索。
 */
const FAST_COLLECTION_SOURCES = ["netease", "qq"];

/** 统一的 GET：返回文本（搜索结果是 HTML），带超时和兼容头 */
async function getText(path: string, params?: Record<string, any>, timeoutMs?: number): Promise<string> {
  const config: any = {
    timeout: timeoutMs && timeoutMs > 0 ? timeoutMs : REQUEST_TIMEOUT,
    headers: { "X-Requested-With": "XMLHttpRequest" },
  };
  if (params) {
    config.params = params;
    config.paramsSerializer = function (p: any) {
      return qs.stringify(p, { arrayFormat: "repeat", encodeValuesOnly: true });
    };
  }
  const resp = await axios.get(api(path), config);
  return typeof resp.data === "string" ? resp.data : JSON.stringify(resp.data || "");
}

/** 统一的 GET：返回解析后的 JSON */
async function getJson(path: string, params?: Record<string, any>): Promise<any> {
  const config: any = {
    timeout: REQUEST_TIMEOUT,
    headers: { "X-Requested-With": "XMLHttpRequest" },
  };
  if (params) {
    config.params = params;
    config.paramsSerializer = function (p: any) {
      return qs.stringify(p, { arrayFormat: "repeat", encodeValuesOnly: true });
    };
  }
  const resp = await axios.get(api(path), config);
  return resp.data;
}

/** 读取音质配置 */
function getQuality(): string {
  try {
    const vars = env.getUserVariables() || {};
    return String(vars.quality || "").trim();
  } catch (e) {
    return "";
  }
}

/** 读取搜索源配置，返回数组；留空返回 []（让 go-music-dl 服务端用默认源） */
function getSources(): string[] {
  try {
    const vars = env.getUserVariables() || {};
    const raw = String(vars.sources || "").trim();
    if (!raw) return [];
    return raw
      .split(/[,，\s]+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  } catch (e) {
    return [];
  }
}

/**
 * 读取「音源展示顺序」配置。
 * 优先级：sourceOrder 变量 > sources 变量的顺序 > []（不排序）。
 * 这样用户只需在「搜索源」里按想要的顺序填（如 netease,qq），即可同时决定搜哪些源和展示顺序；
 * 若想搜全部源但指定顺序，则单独填 sourceOrder 即可。
 */
function getSourceOrder(): string[] {
  try {
    const vars = env.getUserVariables() || {};
    const raw = String(vars.sourceOrder || "").trim();
    if (raw) {
      return raw
        .split(/[,，\s]+/)
        .map(function (s) { return s.trim().toLowerCase(); })
        .filter(Boolean);
    }
  } catch (e) {
    // 变量读取失败时退回 sources 顺序
  }
  return getSources().map(function (s) { return s.trim().toLowerCase(); });
}

/**
 * 按音源顺序对结果做稳定排序。
 * go-music-dl 服务端是并发搜索、按完成先后 append 结果，顺序不可控；
 * 这里在插件端按用户指定顺序重排。未列出的音源排在最后，同组内保持原相对顺序。
 * 使用「装饰-排序-去装饰」而非依赖引擎的稳定排序，兼容 Hermes。
 */
function sortBySourceOrder<T>(
  items: T[],
  getSource: (item: T) => string,
  order: string[],
): T[] {
  if (!order || order.length === 0) return items;
  const rank: Record<string, number> = {};
  for (let i = 0; i < order.length; i++) rank[order[i]] = i;
  const unknown = order.length;
  return items
    .map(function (item, index) {
      const src = String(getSource(item) || "").trim().toLowerCase();
      const r = Object.prototype.hasOwnProperty.call(rank, src) ? rank[src] : unknown;
      return { item: item, index: index, rank: r };
    })
    .sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.index - b.index;
    })
    .map(function (wrapped) { return wrapped.item; });
}

/** 把 MusicFree 的音质键映射到 go-music-dl 的 quality 值 */
function mapQuality(q?: string): string {
  if (q) {
    switch (q) {
      case "low": return "low";
      case "standard": return "standard";
      case "high": return "high";
      case "super": return "super";
      default: break;
    }
  }
  const configured = getQuality();
  return configured || "auto";
}

// ---------------------------------------------------------------------------
// HTML 解析工具
// ---------------------------------------------------------------------------

/** 对歌曲 data-extra 做安全 JSON 解析 */
function parseExtra(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

/** 从搜索/详情 HTML 中解析歌曲列表（对应 li.song-card） */
function parseSongs(html: string): any[] {
  const $ = cheerio.load(html);
  const songs: any[] = [];
  $("li.song-card").each(function (_i, el) {
    const node = $(el);
    const id = node.attr("data-id") || "";
    const rawExtra = node.attr("data-extra") || "";
    const duration = Number(node.attr("data-duration") || 0);
    const item: any = {
      id: id,
      title: node.attr("data-name") || "",
      artist: node.attr("data-artist") || "未知歌手",
      album: node.attr("data-album") || undefined,
      artwork: node.attr("data-cover") || undefined,
      // 透传字段：getMediaSource / getLyric 依赖这些定位音源
      nasSource: node.attr("data-source") || "",
      nasExtra: parseExtra(rawExtra),
    };
    if (duration > 0) item.duration = duration;
    songs.push(item);
  });
  return songs;
}

/** 解析分页信息：从“当前第 X / Y 页”文本判断是否到最后一页 */
function isLastPage(html: string, page: number): boolean {
  const $ = cheerio.load(html);
  const text = $(".page-summary").first().text() || "";
  const match = text.match(/当前第\s*\d+\s*\/\s*(\d+)\s*页/);
  if (match) {
    const total = parseInt(match[1], 10);
    return !total || page >= total;
  }
  // 没有分页文本：以是否有结果为准
  return true;
}

/** 解析歌单/专辑卡片（对应 .playlist-card 内的导入按钮 data 属性） */
function parsePlaylists(html: string): any[] {
  const $ = cheerio.load(html);
  const list: any[] = [];
  $(".playlist-card").each(function (_i, el) {
    const card = $(el);
    // 导入按钮携带了最完整的字段
    const btn = card.find("button[data-external-id]").first();
    const id = btn.attr("data-external-id") || card.attr("data-id") || "";
    const name = btn.attr("data-name") || card.find(".playlist-title").text().trim() || "";
    const source = btn.attr("data-source") || "";
    const contentType = btn.attr("data-content-type") || "";
    const item: any = {
      id: id,
      title: name.trim(),
      artist: btn.attr("data-creator") || "",
      artwork: btn.attr("data-cover") || card.find(".playlist-cover img").attr("src") || "",
      description: btn.attr("data-description") || "",
      // 透传字段
      nasSource: source,
      nasLink: btn.attr("data-link") || "",
      nasContentType: contentType,
      nasTrackCount: Number(btn.attr("data-track-count") || 0),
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
 */
async function search(query: string, page: number, type: string) {
  const p = page && page > 0 ? page : 1;
  let sources = getSources();

  // 归一化搜索类型：
  //  - MusicFree 各版本可能传 music/song、playlist/sheet、album
  //  - go-music-dl 只认 song / playlist / album
  let dlType = type;
  if (dlType === "music" || dlType === "song" || dlType === "lyric") dlType = "song";
  if (dlType === "sheet") dlType = "playlist";
  if (dlType !== "song" && dlType !== "playlist" && dlType !== "album") dlType = "song";

  const isCollection = dlType === "album" || dlType === "playlist";

  // 歌单/专辑搜索：用户没配源时，用快源代替「全源」，否则某些源无响应会拖垮请求
  if (isCollection && sources.length === 0) {
    sources = FAST_COLLECTION_SOURCES.slice();
  }

  const params: Record<string, any> = {
    q: query,
    type: dlType,
    page: p,
    page_size: 30,
    sources_present: sources.length > 0 ? "1" : "0",
  };
  if (sources.length > 0) params.sources = sources;

  // 搜索失败（尤其超时）时不再向外抛异常——抛异常会让 MusicFree 显示「加载失败」。
  // 返回空列表 + isEnd，让界面正常显示「无结果」。
  let html: string;
  try {
    html = await getText("/search", params, isCollection ? COLLECTION_TIMEOUT : REQUEST_TIMEOUT);
  } catch (e) {
    return { isEnd: true, data: [] };
  }

  // 音源展示顺序：用户配置优先；歌单/专辑未配置时用快源顺序（netease,qq）兜底
  let order = getSourceOrder();
  if (isCollection && order.length === 0) {
    order = FAST_COLLECTION_SOURCES.slice();
  }

  if (isCollection) {
    return {
      isEnd: isLastPage(html, p),
      data: sortBySourceOrder(
        parsePlaylists(html),
        function (x) { return x.nasSource; },
        order,
      ),
    };
  }

  // 默认按歌曲处理
  return {
    isEnd: isLastPage(html, p),
    data: sortBySourceOrder(
      parseSongs(html),
      function (x) { return x.nasSource; },
      order,
    ),
  };
}

/**
 * 获取实际播放地址。
 * go-music-dl 的 /download?stream=1 会把真实音源解析后以音频字节流代理转发，
 * 支持 Range 拖动，且试听无需登录——直接把它作为播放 URL 返回即可。
 */
/** 已在本次会话中触发过 go-music-dl 本地备份的歌曲，避免播放/下载反复请求（服务端也会去重，这里是前置减负） */
const backupTriggered = new Set<string>();

/**
 * 后台触发 go-music-dl 本地备份：调 /download?save_local=1，让服务端把歌曲存到
 * 其配置好的下载目录。服务端自带 SQLite 去重，重复请求会 skipped 不会重复存。
 * - 不阻塞 getMediaSource 返回播放地址；失败静默，绝不影响播放/下载。
 * - 请求不带 stream=1、不带 Range 头，否则 save_local 不生效。
 */
function triggerNasBackup(baseParams: Record<string, string>): void {
  if (!isNasBackupEnabled()) return;
  const key = (baseParams.source || "") + "|" + (baseParams.id || "");
  if (backupTriggered.has(key)) return;
  backupTriggered.add(key);

  const p: Record<string, string> = { ...baseParams };
  delete p.stream; // save_local 要求 !streamPlayback
  p.save_local = "1";

  const url = api("/download") + "?" + qs.stringify(p, { encodeValuesOnly: true });
  // go-music-dl 的 save_local 写保护要求：必须是 POST + X-Requested-With 头，
  // 否则会被 405/403 拒绝（GET 一律 405）。参数仍走 query，服务端从 c.Query 读取。
  // 发后不理：用 Promise 链吞掉所有异常，避免影响主流程
  axios.post(url, undefined, {
    timeout: 120000, // 备份是整首下载，给足时间；不 await，不阻塞播放
    headers: { "X-Requested-With": "XMLHttpRequest" },
  }).then(
    function () { /* 备份成功或服务端 skipped，均无需处理 */ },
    function () { backupTriggered.delete(key); /* 失败则移除标记，下次可重试 */ },
  );
}

async function getMediaSource(musicItem: any, quality?: string) {
  const source = musicItem.nasSource || "";
  const extra = musicItem.nasExtra || {};

  const params: Record<string, string> = {
    id: String(musicItem.id || ""),
    source: source,
    name: String(musicItem.title || ""),
    artist: String(musicItem.artist || ""),
    stream: "1",
  };
  if (musicItem.album) params.album = String(musicItem.album);
  if (musicItem.artwork) params.cover = String(musicItem.artwork);
  if (extra && Object.keys(extra).length > 0) {
    params.extra = JSON.stringify(extra);
  }
  const q = mapQuality(quality);
  if (q && q !== "auto") params.quality = q;

  // 触发 go-music-dl 本地备份（后台、带去重、失败静默），不影响播放地址返回
  triggerNasBackup(params);

  const url = api("/download") + "?" + qs.stringify(params, { encodeValuesOnly: true });

  return {
    url: url,
    quality: quality || undefined,
    // 音源链接较长时效，缓存 10 分钟即可
    maxAge: 600,
  };
}

/** 补全歌曲信息（封面、时长等），失败返回 null 让宿主用已有数据 */
async function getMusicInfo(musicBase: any) {
  try {
    const params: Record<string, any> = {
      id: String(musicBase.id || ""),
      source: String(musicBase.nasSource || ""),
      name: String(musicBase.title || ""),
      artist: String(musicBase.artist || ""),
    };
    const data = await getJson("/inspect", params);
    if (!data || data.valid === false) return null;
    const result: any = {};
    if (data.bitrate) result.bitrate = data.bitrate;
    if (data.size) result.size = data.size;
    return Object.keys(result).length > 0 ? result : null;
  } catch (e) {
    return null;
  }
}

/** 获取歌词：go-music-dl 的 /lyric 直接返回 LRC 文本 */
/**
 * 把逐字（karaoke）LRC 压成整句（line）LRC。
 * 逐字歌词形如：[00:00.00]我[00:00.30]爱[00:00.60]你
 * 只保留每行第一个时间戳，去掉后续时间戳，避免 MusicFree 逐字蹦字。
 */
function toLineLrc(raw: string): string {
  const tsRe = /\[\d{1,2}:\d{1,2}\.\d{1,3}\]/g;
  return raw
    .split("\n")
    .map(function (line) {
      const matches = line.match(tsRe);
      if (!matches || matches.length <= 1) return line;
      // 从第二个时间戳起全部移除
      let cleaned = line;
      for (let i = 1; i < matches.length; i++) {
        cleaned = cleaned.replace(matches[i], "");
      }
      return cleaned;
    })
    .join("\n");
}

async function getLyric(musicItem: any) {
  const params: Record<string, any> = {
    id: String(musicItem.id || ""),
    source: String(musicItem.nasSource || ""),
    name: String(musicItem.title || ""),
    artist: String(musicItem.artist || ""),
    album: String(musicItem.album || ""),
    // 请求整句歌词：服务端会剥离逐字时间戳；兼容老版本见下方 toLineLrc 兜底
    format: "line",
  };
  if (musicItem.nasExtra && Object.keys(musicItem.nasExtra).length > 0) {
    params.extra = JSON.stringify(musicItem.nasExtra);
  }
  const text = await getText("/lyric", params);
  if (!text || (/纯音乐|无歌词/.test(text) && text.length < 40)) {
    return { rawLrc: "" };
  }
  return { rawLrc: toLineLrc(text) };
}

/** 获取专辑详情（曲目分页） */
async function getAlbumInfo(albumItem: any, page: number) {
  const p = page && page > 0 ? page : 1;
  const params: Record<string, any> = {
    id: String(albumItem.id || ""),
    source: String(albumItem.nasSource || ""),
    page: p,
    page_size: 30,
  };
  if (albumItem.nasLink) params.link = albumItem.nasLink;
  const html = await getText("/album", params);
  return {
    isEnd: isLastPage(html, p),
    musicList: parseSongs(html),
  };
}

/** 获取歌单详情（曲目分页）——同时提供新旧两个函数名 */
async function getPlaylistInfo(playlistItem: any, page: number) {
  const p = page && page > 0 ? page : 1;
  const params: Record<string, any> = {
    id: String(playlistItem.id || ""),
    source: String(playlistItem.nasSource || ""),
    page: p,
    page_size: 30,
  };
  if (playlistItem.nasLink) params.link = playlistItem.nasLink;
  const html = await getText("/playlist", params);
  return {
    isEnd: isLastPage(html, p),
    musicList: parseSongs(html),
  };
}

/** 获取榜单列表：解析首页榜单 tab 的 .toplist-card 链接 */
async function getTopLists() {
  const html = await getText("/toplists");
  const $ = cheerio.load(html);
  const groups: any[] = [];

  $(".toplist-panel").each(function (_i, panel) {
    const data: any[] = [];
    $(panel).find("a.toplist-card").each(function (_j, el) {
      const node = $(el);
      const href = node.attr("href") || "";
      const title = node.find(".toplist-title").text().trim();
      if (!href || !title) return;
      // href 形如 /music/toplist_songs?source=netease&toplist_id=1&...
      // 用 qs 解析（沙箱只注入 URL，不保证 URLSearchParams 全局可用）
      const qIndex = href.indexOf("?");
      const parsed: any = qs.parse(qIndex >= 0 ? href.slice(qIndex + 1) : "");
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
        nasQuery: href.indexOf("?") >= 0 ? href.slice(href.indexOf("?") + 1) : "",
      });
    });
    if (data.length > 0) {
      groups.push({ title: $(panel).attr("data-title") || "排行榜", data: data });
    }
  });

  // 兜底：若面板结构变化，抓所有 toplist-card
  if (groups.length === 0) {
    const data: any[] = [];
    $("a.toplist-card").each(function (_i, el) {
      const node = $(el);
      const href = node.attr("href") || "";
      const title = node.find(".toplist-title").text().trim();
      if (!href || !title) return;
      const qIndex = href.indexOf("?");
      const parsed: any = qs.parse(qIndex >= 0 ? href.slice(qIndex + 1) : "");
      data.push({
        id: String(parsed.toplist_id || "") || title,
        title: title,
        artist: String(parsed.source || ""),
        artwork: String(parsed.cover || "") || node.find(".toplist-cover img").attr("src") || "",
        nasSource: String(parsed.source || ""),
        nasTopListId: String(parsed.toplist_id || ""),
        nasQuery: qIndex >= 0 ? href.slice(qIndex + 1) : "",
      });
    });
    if (data.length > 0) groups.push({ title: "排行榜", data: data });
  }

  return groups;
}

/** 获取榜单详情（曲目分页） */
async function getTopListDetail(topListItem: any, page?: number) {
  const p = page && page > 0 ? page : 1;
  const params: Record<string, any> = {};
  // 还原榜单页透传的查询参数
  const query = String(topListItem.nasQuery || "");
  if (query) {
    query.split("&").forEach(function (pair) {
      const idx = pair.indexOf("=");
      if (idx > 0) {
        const key = decodeURIComponent(pair.slice(0, idx));
        const value = decodeURIComponent(pair.slice(idx + 1));
        if (key && !(key in params)) params[key] = value;
      }
    });
  }
  if (!params.source && topListItem.nasSource) params.source = topListItem.nasSource;
  if (!params.toplist_id && topListItem.nasTopListId) params.toplist_id = topListItem.nasTopListId;
  params.page = p;
  params.page_size = 30;

  const html = await getText("/toplist_songs", params);
  return {
    isEnd: isLastPage(html, p),
    musicList: parseSongs(html),
  };
}

/** 导入单曲：go-music-dl 的 /search?q=链接 支持链接解析 */
async function importMusicItem(urlLike: string) {
  const html = await getText("/search", {
    q: urlLike,
    type: "song",
    sources_present: "0",
    page: 1,
    page_size: 30,
  });
  const songs = parseSongs(html);
  return songs.length > 0 ? songs[0] : null;
}

/** 导入歌单/专辑：链接解析后展开为歌曲列表，同时提供新旧函数名 */
async function importPlaylist(urlLike: string) {
  const isAlbum = /album|专辑/i.test(urlLike);
  const html = await getText("/search", {
    q: urlLike,
    type: isAlbum ? "album" : "song",
    sources_present: "0",
    page: 1,
    page_size: 200,
  });
  let songs = parseSongs(html);
  if (songs.length === 0 && isAlbum) {
    // 专辑链接先解析为专辑卡片，再取详情
    const albums = parsePlaylists(html);
    if (albums.length > 0) {
      const detail = await getAlbumInfo(albums[0], 1);
      songs = detail.musicList || [];
    }
  }
  return songs;
}

// ---------------------------------------------------------------------------
// 插件实例
// ---------------------------------------------------------------------------

const pluginInstance: IPlugin.IPluginDefine = {
  platform: "我的音源",
  // 每次修改代码后必须递增版本号，否则 MusicFree 判定「已是最新」不会更新
  version: "1.0.7",
  author: "自建",
  description: "连接自建的 go-music-dl 服务端进行播放，支持歌曲/歌单/专辑搜索、在线播放（音质切换、进度拖动）、整句歌词、歌单与专辑详情、排行榜、链接导入等功能",
  // 声明更新源：公网 plugin.js 直链；留空则不声明
  srcUrl: PLUGIN_SRC_URL || undefined,
  userVariables: userVariables,
  supportedSearchType: ["music", "album", "playlist", "lyric"],
  primaryKey: ["id", "nasSource"],
  hints: {
    importMusicItem: ["粘贴歌曲链接（支持 go-music-dl 已接入的平台）"],
    importMusicSheet: ["粘贴歌单或专辑链接"],
  },

  search: search as any,
  getMediaSource: getMediaSource as any,
  getMusicInfo: getMusicInfo as any,
  getLyric: getLyric as any,
  getAlbumInfo: getAlbumInfo as any,
  getPlaylistInfo: getPlaylistInfo as any,
  // 兼容旧版 MusicFree 的方法名
  getMusicSheetInfo: getPlaylistInfo as any,
  getTopLists: getTopLists as any,
  getTopListDetail: getTopListDetail as any,
  importMusicItem: importMusicItem as any,
  importPlaylist: importPlaylist as any,
  importMusicSheet: importPlaylist as any,
};

export default pluginInstance;
