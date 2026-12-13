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

/** 插件来源名（平台名）。同时用于 platform 字段与「自有歌单」标签文字，改一处即可同步。 */
const PLATFORM_NAME = "我的音源";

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
  // 以下三项已按需求在插件内写死，不再作为用户变量暴露：
  //  - autoSwitchSource：写死关闭（音源失效自动换源）
  //  - proxyCover      ：写死开启（封面走服务端代理）
  //  - lyricMode       ：写死整句模式
  // 功能代码均保留，日后若要重新开放，见 CHANGELOG / 项目待办。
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

/** 通用开关变量读取：填 1/true/on/yes 视为开启，否则关闭 */
function getFlag(key: string): boolean {
  try {
    const vars = env.getUserVariables() || {};
    const raw = String(vars[key] || "").trim().toLowerCase();
    return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
  } catch (e) {
    return false;
  }
}

/**
 * 音源失效自动换源：已在插件内写死为「关闭」。
 * 换源功能代码（getMediaSource 中的 /inspect + /switch_source）完整保留，
 * 日后若要开放给用户，改这里读 getFlag("autoSwitchSource") 并把变量加回 userVariables 即可。
 */
function isAutoSwitchEnabled(): boolean {
  return false;
}

/**
 * 封面代理：已在插件内写死为「开启」。
 * 所有封面地址都会经服务端 /cover_proxy，规避防盗链/跨域裂图。
 * 日后若要开放给用户，改这里读 getFlag("proxyCover") 并把变量加回 userVariables 即可。
 */
function isCoverProxyEnabled(): boolean {
  return true;
}

/**
 * 把封面原始地址改为服务端代理地址。
 * 服务端 /cover_proxy?url=...&source=... 会做白名单/同源校验并转发，规避防盗链。
 */
function proxyCoverUrl(rawUrl: string, source: string): string {
  if (!rawUrl) return rawUrl;
  // 已是代理地址则不重复包装
  if (rawUrl.indexOf("/cover_proxy") >= 0) return rawUrl;
  const proxy = api("/cover_proxy") + "?" + qs.stringify({
    url: rawUrl,
    source: source || "",
  }, { encodeValuesOnly: true });
  return proxy;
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
    const source = node.attr("data-source") || "";
    const cover = node.attr("data-cover") || undefined;
    const albumId = node.attr("data-album-id") || undefined;
    const item: any = {
      id: id,
      title: node.attr("data-name") || "",
      artist: node.attr("data-artist") || "未知歌手",
      album: node.attr("data-album") || undefined,
      artwork: isCoverProxyEnabled() && cover ? proxyCoverUrl(cover, source) : cover,
      // 透传字段：getMediaSource / getLyric 依赖这些定位音源
      nasSource: source,
      nasExtra: parseExtra(rawExtra),
      // 专辑 ID：供「艺人作品-专辑」从歌曲反查专辑使用
      nasAlbumId: albumId,
    };
    if (duration > 0) item.duration = duration;
    songs.push(item);
  });
  return songs;
}

/** 解析分页信息：从“当前第 X / Y 页”文本判断是否到最后一页 */
/**
 * 从歌曲搜索结果 HTML 中聚合艺人项（对应 MusicFree 的 artist 类型搜索）。
 * go-music-dl 的 /search 只有 song/playlist/album，没有独立艺人接口，
 * 因此艺人搜索走 song，再把结果里每首歌的歌手字段拆分、去重，生成艺人项。
 * 返回 MusicFree 期望的 { id, name, artwork } 结构——name 必须有值，否则会显示「未知作者」。
 */
function parseArtists(html: string): any[] {
  const $ = cheerio.load(html);
  const map = new Map<string, any>();
  $("li.song-card").each(function (_i, el) {
    const node = $(el);
    const rawArtist = node.attr("data-artist") || "";
    const source = node.attr("data-source") || "";
    const rawCover = node.attr("data-cover") || "";
    // 多歌手字段拆分：与服务端 artistTokens / 前端 matchArtist 保持一致
    const parts = String(rawArtist).split(/[\/,，、&;；|]/);
    parts.forEach(function (part) {
      const name = part.trim();
      if (!name || name === "未知歌手") return;
      const key = name.toLowerCase();
      let entry = map.get(key);
      if (!entry) {
        entry = { id: name, name: name, artwork: "", avatar: "" };
        map.set(key, entry);
      }
      // 取该歌手第一张非空封面作为头像。服务端无独立歌手头像接口，
      // 用其歌曲的封面（通常是专辑封面）兜底；开启代理时走服务端 /cover_proxy 规避防盗链。
      if ((!entry.artwork || !entry.avatar) && rawCover) {
        const artwork = isCoverProxyEnabled() ? proxyCoverUrl(rawCover, source) : rawCover;
        if (!entry.artwork) entry.artwork = artwork;
        if (!entry.avatar) entry.avatar = artwork;
      }
    });
  });
  return Array.from(map.values());
}

/**
 * 从歌曲结果里聚合专辑项，用于「艺人作品 - 专辑」tab。
 * go-music-dl 没有「按歌手搜专辑」的能力（/search?type=album 是把关键词当专辑名搜，
 * 且 exact_artist 只作用于 song），所以改用该歌手的歌曲结果，按 data-album-id 反查专辑。
 * 生成的字段与 parsePlaylists 一致，可直接喂给 getAlbumInfo。
 */
function parseAlbumsFromSongs(html: string, artistName?: string): any[] {
  const $ = cheerio.load(html);
  const albums: any[] = [];
  const seen = new Set<string>();
  $("li.song-card").each(function (_i, el) {
    const node = $(el);
    const source = node.attr("data-source") || "";
    const albumId = node.attr("data-album-id") || "";
    const albumName = node.attr("data-album") || "";
    const rawCover = node.attr("data-cover") || "";
    if (!albumName) return;
    // 有歌手名时，跳过明显不属于该歌手的歌（空歌手除外，信任服务端 exact_artist）
    const rawArtist = node.attr("data-artist") || "";
    if (artistName && rawArtist && rawArtist !== "未知歌手") {
      const want = artistName.toLowerCase();
      const hit = String(rawArtist).toLowerCase().split(/[\/,，、&;；|]/).some(function (part) {
        const t = part.trim();
        return !!t && (t.indexOf(want) >= 0 || (want.indexOf(t) >= 0 && t.length > 1));
      });
      if (!hit) return;
    }
    // 去重键优先用 albumId；无 albumId 时用「音源|专辑名」，避免跨源同名专辑被误并
    const key = albumId
      ? source + "|" + albumId
      : source + "|" + albumName.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const artwork = isCoverProxyEnabled() && rawCover ? proxyCoverUrl(rawCover, source) : rawCover;
    albums.push({
      id: albumId || albumName,
      title: albumName,
      artist: rawArtist || artistName || "",
      artwork: artwork,
      description: "",
      nasSource: source,
      nasLink: "",
      nasContentType: "album",
    });
  });
  return albums;
}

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
    const rawCover = btn.attr("data-cover") || card.find(".playlist-cover img").attr("src") || "";
    const item: any = {
      id: id,
      title: name.trim(),
      artist: btn.attr("data-creator") || "",
      artwork: isCoverProxyEnabled() && rawCover ? proxyCoverUrl(rawCover, source) : rawCover,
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

/**
 * 解析「自有歌单」卡片（/my_collections 页面，source=local）。
 * 与 parsePlaylists 不同：本地歌单卡片没有「导入本地」按钮（button[data-external-id]），
 * 它带的是编辑/删除按钮 data-id、下载按钮 data-container-id，标题在 .playlist-title。
 * 这里给每条打上 nasKind=collection 标记，供 getRecommendPlaylistsByTag / getPlaylistInfo 分流。
 */
function parseLocalCollections(html: string): any[] {
  const $ = cheerio.load(html);
  const list: any[] = [];
  $(".playlist-card").each(function (_i, el) {
    const card = $(el);
    const editBtn = card.find("button.col-action-btn[data-id]").first();
    const dlBtn = card.find("button[data-container-id]").first();
    const id =
      editBtn.attr("data-id") ||
      dlBtn.attr("data-container-id") ||
      card.attr("data-id") ||
      "";
    if (!id) return;
    const name =
      editBtn.attr("data-name") ||
      card.find(".playlist-title").text().trim() ||
      "";
    const rawCover =
      editBtn.attr("data-cover") ||
      card.find(".playlist-cover img").attr("src") ||
      "";
    const cover = isCoverProxyEnabled() && rawCover ? proxyCoverUrl(rawCover, "local") : rawCover;
    list.push({
      id: id,
      title: name.trim(),
      artist: "",
      artwork: cover,
      description: "",
      nasSource: "local",
      nasKind: "collection",
      nasLink: "",
      nasContentType: "playlist",
    });
  });
  return list;
}

/**
 * 解析 /collections 返回的 JSON 数组（自有/自建歌单列表）。
 * 服务端字段见 Collection：id/name/description/cover/link/content_type/track_count。
 * 输出结构与 parseLocalCollections 一致，供 getRecommendPlaylistsByTag 复用。
 */
function parseLocalCollectionsJson(data: any): any[] {
  const list: any[] = [];
  if (!Array.isArray(data)) return list;
  data.forEach(function (c: any) {
    if (!c) return;
    const id = c.id !== undefined && c.id !== null ? String(c.id) : "";
    if (!id) return;
    const rawCover = String(c.cover || "");
    const cover = isCoverProxyEnabled() && rawCover ? proxyCoverUrl(rawCover, "local") : rawCover;
    list.push({
      id: id,
      title: String(c.name || "").trim(),
      artist: "",
      artwork: cover,
      description: String(c.description || ""),
      nasSource: "local",
      nasKind: "collection",
      nasLink: String(c.link || ""),
      nasContentType: String(c.content_type || "playlist"),
      nasTrackCount: Number(c.track_count || 0),
    });
  });
  return list;
}

/**
 * 解析 /collections/:id/songs 返回的 JSON 数组（自有歌单曲目）。
 * 服务端字段见 collectionSongsJSON：id/source/extra/name/artist/album/album_id/cover/duration。
 * 输出结构与 parseSongs 对齐，供 getPlaylistInfo 复用。
 */
function parseSongsFromJson(data: any): any[] {
  const songs: any[] = [];
  if (!Array.isArray(data)) return songs;
  data.forEach(function (s: any) {
    if (!s) return;
    const id = s.id !== undefined && s.id !== null ? String(s.id) : "";
    if (!id) return;
    const source = String(s.source || "local");
    const rawCover = s.cover || undefined;
    // 服务端 extra 已是对象；兼容旧数据里仍是 JSON 字符串的情况
    let extra: any = s.extra;
    if (typeof extra === "string") extra = parseExtra(extra);
    if (!extra || typeof extra !== "object" || Array.isArray(extra)) extra = {};
    const duration = Number(s.duration || 0);
    const item: any = {
      id: id,
      title: String(s.name || ""),
      artist: String(s.artist || "未知歌手"),
      album: s.album || undefined,
      artwork: isCoverProxyEnabled() && rawCover ? proxyCoverUrl(rawCover, source) : rawCover,
      nasSource: source,
      nasExtra: extra,
      nasAlbumId: s.album_id || undefined,
    };
    if (duration > 0) item.duration = duration;
    songs.push(item);
  });
  return songs;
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
  //  - MusicFree 各版本可能传 music/song、playlist/sheet、album、artist
  //  - go-music-dl 只认 song / playlist / album
  //  - artist 不能被降级成 song：否则返回的是歌曲项（title/artist），
  //    MusicFree 作者 tab 期望艺人项（name），会显示成一片「未知作者」。
  //    这里记住 isArtist，请求仍走 song，但返回时用 parseArtists 聚合成艺人项。
  let dlType = type;
  const isArtist = dlType === "artist";
  if (dlType === "music" || dlType === "song" || dlType === "lyric" || dlType === "artist") dlType = "song";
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

  // 艺人搜索：从歌曲结果聚合出艺人项（带 name），而不是返回歌曲项
  if (isArtist) {
    return { isEnd: isLastPage(html, p), data: parseArtists(html) };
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
/**
 * 已触发过本地备份的歌曲去重表（key = 音源|歌曲ID）。
 * 用带 TTL + 容量上限的 Map 替代无限增长的 Set，避免长会话内存泄漏。
 */
const BACKUP_DEDUP_TTL = 10 * 60 * 1000; // 10 分钟后允许再次触发
const BACKUP_DEDUP_MAX = 500; // 最多缓存 500 条
const backupTriggered = new Map<string, number>();

/** 去重表是否已命中（命中且未过期） */
function backupRecentlyTriggered(key: string, now: number): boolean {
  const ts = backupTriggered.get(key);
  if (ts === undefined) return false;
  if (now - ts > BACKUP_DEDUP_TTL) {
    backupTriggered.delete(key);
    return false;
  }
  return true;
}

/** 记录一次触发，并做容量裁剪（删除最旧的条目） */
function markBackupTriggered(key: string, now: number): void {
  backupTriggered.set(key, now);
  if (backupTriggered.size > BACKUP_DEDUP_MAX) {
    // Map 保持插入顺序，删除最早的若干条
    let toRemove = backupTriggered.size - BACKUP_DEDUP_MAX;
    const it = backupTriggered.keys();
    while (toRemove-- > 0) {
      const oldest = it.next();
      if (oldest.done) break;
      backupTriggered.delete(oldest.value);
    }
  }
}

/**
 * 后台触发 go-music-dl 本地备份：调 /download?save_local=1，让服务端把歌曲存到
 * 其配置好的下载目录。服务端自带 SQLite 去重，重复请求会 skipped 不会重复存。
 * - 不阻塞 getMediaSource 返回播放地址；失败静默，绝不影响播放/下载。
 * - 请求不带 stream=1、不带 Range 头，否则 save_local 不生效。
 */
function triggerNasBackup(baseParams: Record<string, string>): void {
  if (!isNasBackupEnabled()) return;
  const key = (baseParams.source || "") + "|" + (baseParams.id || "");
  const now = Date.now();
  if (backupRecentlyTriggered(key, now)) return;
  markBackupTriggered(key, now);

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

/**
 * 探活：调 /inspect 判断当前音源是否有效。
 * 返回 true=有效或探活不可用（不阻塞播放）；false=明确失效，需要换源。
 */
async function inspectValid(musicItem: any, quality?: string): Promise<boolean> {
  try {
    const params: Record<string, any> = {
      id: String(musicItem.id || ""),
      source: String(musicItem.nasSource || ""),
      name: String(musicItem.title || ""),
      artist: String(musicItem.artist || ""),
    };
    if (musicItem.nasExtra && Object.keys(musicItem.nasExtra).length > 0) {
      params.extra = JSON.stringify(musicItem.nasExtra);
    }
    const q = mapQuality(quality);
    if (q && q !== "auto") params.quality = q;
    const data = await getJson("/inspect", params);
    // 只有明确 valid===false 才判定失效；网络异常/字段缺失一律放行，避免误伤
    if (data && data.valid === false) return false;
    return true;
  } catch (e) {
    return true;
  }
}

/**
 * 换源：调 /switch_source 按歌名/歌手/时长匹配一个替代音源。
 * 成功返回新的 { id, source, extra, ... }，失败返回 null。
 */
async function switchSource(musicItem: any): Promise<any | null> {
  try {
    const params: Record<string, any> = {
      name: String(musicItem.title || ""),
      artist: String(musicItem.artist || ""),
      source: String(musicItem.nasSource || ""),
    };
    if (musicItem.duration && musicItem.duration > 0) {
      params.duration = String(Math.round(musicItem.duration));
    }
    const target = getSources()[0];
    if (target) params.target = target;
    const data = await getJson("/switch_source", params);
    if (data && data.id && data.source && data.source !== musicItem.nasSource) {
      return data;
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function getMediaSource(musicItem: any, quality?: string) {
  let id = String(musicItem.id || "");
  let source = musicItem.nasSource || "";
  let extra = musicItem.nasExtra || {};

  // 智能换源：探活失效时，用 /switch_source 匹配替代音源
  if (isAutoSwitchEnabled()) {
    const valid = await inspectValid(musicItem, quality);
    if (!valid) {
      const alt = await switchSource(musicItem);
      if (alt) {
        id = String(alt.id || id);
        source = String(alt.source || source);
        // 服务端返回的 extra 可能是对象或 JSON 字符串
        if (typeof alt.extra === "string") {
          extra = parseExtra(alt.extra);
        } else if (alt.extra && typeof alt.extra === "object") {
          extra = alt.extra;
        }
      }
    }
  }

  const params: Record<string, string> = {
    id: id,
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
    // MusicItem 无 duration 的兜底：服务端 inspect 偶尔返回时长
    if (!musicBase.duration && data.duration && data.duration > 0) {
      result.duration = data.duration;
    }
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

/**
 * 歌词模式：已在插件内写死为「整句模式」（line）。
 * 逐字模式（karaoke）的功能代码完整保留，日后若要开放给用户，
 * 改这里恢复读取用户变量并把 lyricMode 加回 userVariables 即可。
 */
function getLyricMode(): "line" | "karaoke" {
  return "line";
}

async function getLyric(musicItem: any) {
  const mode = getLyricMode();
  const params: Record<string, any> = {
    id: String(musicItem.id || ""),
    source: String(musicItem.nasSource || ""),
    name: String(musicItem.title || ""),
    artist: String(musicItem.artist || ""),
    album: String(musicItem.album || ""),
    // line=服务端直接返回整句；auto/karaoke=保留原始（可能逐字）
    format: mode === "karaoke" ? "auto" : "line",
  };
  if (musicItem.nasExtra && Object.keys(musicItem.nasExtra).length > 0) {
    params.extra = JSON.stringify(musicItem.nasExtra);
  }
  const text = await getText("/lyric", params);
  if (!text || (/纯音乐|无歌词/.test(text) && text.length < 40)) {
    return { rawLrc: "" };
  }
  if (mode === "karaoke") {
    // 逐字模式：原样返回，由 MusicFree 解析逐字时间戳
    return { rawLrc: text };
  }
  // 整句模式：服务端 format=line 已处理，toLineLrc 兜底老版本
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
  const source = String(playlistItem.nasSource || "");
  const kind = String(playlistItem.nasKind || "");
  // 自有歌单（source=local）详情：改用 JSON 接口 /collections/:id/songs（免疫界面改版），
  // 不走 /playlist（后者要求 source 有详情函数）。服务端版本过旧时回退到 /collection HTML 页。
  if (source === "local" || kind === "collection") {
    const cid = String(playlistItem.id || "");
    try {
      const data = await getJson("/collections/" + encodeURIComponent(cid) + "/songs");
      if (Array.isArray(data)) {
        // /collections/:id/songs 一次性返回全部歌曲、无分页
        return { isEnd: true, musicList: parseSongsFromJson(data) };
      }
    } catch (e) {
      // fall through 到 HTML 兜底
    }
    const html = await getText("/collection", { id: cid });
    return { isEnd: true, musicList: parseSongs(html) };
  }
  const params: Record<string, any> = {
    id: String(playlistItem.id || ""),
    source: source,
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

// ---------------------------------------------------------------------------
// 推荐歌单（MusicFree「热门歌单」页：getRecommendPlaylistTags + getRecommendPlaylistsByTag）
// ---------------------------------------------------------------------------

/** 平台源（去掉 local，local 视为「自有歌单」） */
function getPlatformSources(): string[] {
  return getSources().filter(function (s) { return s.trim().toLowerCase() !== "local"; });
}

/**
 * 解析 /playlist_categories 页面的分类标签，按音源归类。
 * 每个 chip 的 href 形如 /music/category_playlists?source=netease&category_id=xxx&category_name=...
 * 返回 { source: tag[] }。
 */
function parseCategoryTags(html: string): Record<string, any[]> {
  const $ = cheerio.load(html);
  const bySource: Record<string, any[]> = {};
  $("a.category-chip").each(function (_i, el) {
    const node = $(el);
    const href = node.attr("href") || "";
    const qIndex = href.indexOf("?");
    if (qIndex < 0) return;
    const parsed: any = qs.parse(href.slice(qIndex + 1));
    const source = String(parsed.source || "").trim();
    const categoryId = String(parsed.category_id || "").trim();
    if (!source) return;
    const title =
      node.find(".category-chip-name").text().trim() ||
      String(parsed.category_name || categoryId || "分类");
    const tag = {
      id: source + "::" + categoryId,
      title: title,
      nasKind: "category",
      nasSource: source,
      nasCategoryId: categoryId,
      nasCategoryName: String(parsed.category_name || title),
    };
    if (!bySource[source]) bySource[source] = [];
    bySource[source].push(tag);
  });
  return bySource;
}

/**
 * 推荐歌单分类标签。
 * 顺序：pinned = [自有歌单, 平台收藏歌单(探测到 cookie 才有)]；
 *       data = 平台音源歌单，按「搜索源」变量顺序排列各音源分组。
 */
async function getRecommendPlaylistTags() {
  const platformSources = getPlatformSources();
  const order = getSources().map(function (s) { return s.trim().toLowerCase(); });
  const catParams = platformSources.length > 0 ? { sources: platformSources } : undefined;
  const colParams = platformSources.length > 0 ? { sources: platformSources } : undefined;

  // 分类页较慢（服务端并发各源接口），收藏页用于探测登录态，推荐页用于每日推荐 tag；
  // 三者并行、各自容错。
  const results = await Promise.all([
    getText("/playlist_categories", catParams, COLLECTION_TIMEOUT).catch(function () { return ""; }),
    getText("/user_playlists", colParams, 15000).catch(function () { return ""; }),
    getText("/recommend", catParams, COLLECTION_TIMEOUT).catch(function () { return ""; }),
  ]);
  const catHtml = results[0] || "";
  const userHtml = results[1] || "";
  const recommendHtml = results[2] || "";

  // pinned 第一：服务端自有歌单（不依赖 cookie，始终显示）
  const pinned: any[] = [
    { id: "__local_collections__", title: PLATFORM_NAME + "歌单", nasKind: "collection" },
  ];

  // pinned 第二：平台账号收藏歌单——仅当服务端返回了实际歌单（说明有登录 cookie）才显示
  const $user = cheerio.load(userHtml);
  if ($user("button[data-external-id]").length > 0) {
    pinned.push({
      id: "__user_playlists__",
      title: "平台云歌单",
      nasKind: "user",
      nasSources: platformSources,
    });
  }

  // pinned 第三：每日推荐歌单——仅当服务端返回了实际歌单卡片才显示
  const $recommend = cheerio.load(recommendHtml);
  if ($recommend("button[data-external-id]").length > 0) {
    pinned.push({
      id: "__daily_recommend__",
      title: "每日推荐",
      nasKind: "recommend",
      nasSources: platformSources,
    });
  }

  // data：平台音源歌单，按搜索源顺序分组
  const bySource = parseCategoryTags(catHtml);
  const groups: any[] = [];
  const rank: Record<string, number> = {};
  for (let i = 0; i < order.length; i++) rank[order[i]] = i;
  const unknown = order.length;
  const sources = Object.keys(bySource).sort(function (a, b) {
    const ra = Object.prototype.hasOwnProperty.call(rank, a.toLowerCase()) ? rank[a.toLowerCase()] : unknown;
    const rb = Object.prototype.hasOwnProperty.call(rank, b.toLowerCase()) ? rank[b.toLowerCase()] : unknown;
    return ra - rb;
  });
  for (const src of sources) {
    if (bySource[src] && bySource[src].length > 0) {
      groups.push({ title: src, data: bySource[src] });
    }
  }

  return { pinned: pinned, data: groups };
}

/** 按标签取推荐歌单：自有歌单 / 平台收藏 / 平台分类 三条分流 */
async function getRecommendPlaylistsByTag(tag: any, page?: number) {
  const p = page && page > 0 ? page : 1;
  const kind = String((tag && tag.nasKind) || "");

  if (kind === "collection") {
    // 自有歌单列表：改用 JSON 接口 /collections（免疫界面改版）；
    // 万一服务端版本过旧不支持，回退到旧的 HTML 页面 /my_collections。
    try {
      const data = await getJson("/collections");
      if (Array.isArray(data)) {
        return { isEnd: true, data: parseLocalCollectionsJson(data) };
      }
    } catch (e) {
      // fall through 到 HTML 兜底
    }
    const html = await getText("/my_collections");
    return { isEnd: true, data: parseLocalCollections(html) };
  }

  if (kind === "user") {
    const sources: string[] = Array.isArray(tag.nasSources) ? tag.nasSources : getPlatformSources();
    const html = await getText("/user_playlists", sources.length ? { sources: sources } : undefined);
    return { isEnd: true, data: parsePlaylists(html) };
  }

  if (kind === "recommend") {
    const sources: string[] = Array.isArray(tag.nasSources) ? tag.nasSources : getPlatformSources();
    const html = await getText("/recommend", sources.length ? { sources: sources } : undefined, COLLECTION_TIMEOUT);
    return { isEnd: true, data: parsePlaylists(html) };
  }

  if (kind === "category") {
    const params: Record<string, any> = {
      source: String(tag.nasSource || ""),
      category_id: String(tag.nasCategoryId || ""),
      category_name: String(tag.nasCategoryName || ""),
      page: p,
      page_size: 30,
    };
    const html = await getText("/category_playlists", params, COLLECTION_TIMEOUT);
    return { isEnd: isLastPage(html, p), data: parsePlaylists(html) };
  }

  return { isEnd: true, data: [] };
}

/**
 * 艺人作品（官方 getArtistWorks）。
 * go-music-dl 无专门艺人接口：用 /search?q=艺人名 搜索，再按歌手字段过滤出该艺人的作品。
 * type=album 走专辑搜索（parsePlaylists），type=music/其他走歌曲搜索（parseSongs）。
 */
async function getArtistWorks(artistItem: any, page: number, type: string) {
  const p = page && page > 0 ? page : 1;
  const name = String((artistItem && (artistItem.name || artistItem.title || artistItem.artist)) || "").trim();
  if (!name) return { isEnd: true, data: [] };

  const isAlbum = type === "album";
  // 专辑 tab 也走 song 搜索：服务端 /search?type=album 是把关键词当「专辑名」搜，
  // 用歌手名去搜基本搜不到，会显示「暂无专辑」。改为用 exact_artist 取该歌手的歌曲，
  // 再从结果的 data-album-id 反查专辑（见 parseAlbumsFromSongs）。
  const params: Record<string, any> = {
    q: name,
    type: "song",
    page: p,
    // 专辑需要按专辑名去重，多取一些歌曲才能聚合出更多专辑
    page_size: isAlbum ? 100 : 30,
    sources_present: "0",
  };
  // 服务端原生支持 exact_artist 精确歌手过滤（仅 song 搜索生效），
  // 比前端字符串匹配更准，且能覆盖歌手字段为空的场景。
  params.exact_artist = name;

  let html: string;
  try {
    html = await getText("/search", params, REQUEST_TIMEOUT);
  } catch (e) {
    return { isEnd: true, data: [] };
  }

  // 按歌手字段二次过滤：
  // - 歌手字段有效时，命中艺人名才保留（大小写/空格不敏感）
  // - 歌手字段为空或「未知歌手」时，信任服务端 exact_artist 的精确过滤结果直接保留，
  //   避免把服务端已经选好的歌误杀成空列表。
  const want = name.toLowerCase();
  const matchArtist = (a: string): boolean => {
    const s = String(a || "").toLowerCase();
    if (!s || s === "未知歌手") return true;
    // 处理 "歌手A / 歌手B"、"歌手A,歌手B" 等多歌手分隔
    return s.split(/[\/,，、&;；|]/).some(function (part) {
      const t = part.trim();
      if (!t) return false;
      return t.indexOf(want) >= 0 || (want.indexOf(t) >= 0 && t.length > 1);
    });
  };

  if (isAlbum) {
    // 从该歌手的歌曲结果里按 albumId 聚合专辑，而不是拿歌手名去搜专辑名
    const albums = parseAlbumsFromSongs(html, name);
    return { isEnd: isLastPage(html, p), data: albums };
  }
  const songs = parseSongs(html).filter(function (x) { return matchArtist(x.artist); });
  return { isEnd: isLastPage(html, p), data: songs };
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
  platform: PLATFORM_NAME,
  // 每次修改代码后必须递增版本号，否则 MusicFree 判定「已是最新」不会更新
  version: "1.0.8",
  author: "自建",
  description: "连接自建的 go-music-dl 服务端进行播放，支持歌曲/歌单/专辑/艺人搜索、在线播放（音质切换、进度拖动、失效自动换源）、整句/逐字歌词、歌单与专辑详情、排行榜、热门歌单（自有歌单/收藏/每日推荐/分类）、封面代理、链接导入等功能",
  // 声明更新源：公网 plugin.js 直链；留空则不声明
  srcUrl: PLUGIN_SRC_URL || undefined,
  userVariables: userVariables,
  supportedSearchType: ["music", "album", "artist", "playlist", "lyric"],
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
  getArtistWorks: getArtistWorks as any,
  getPlaylistInfo: getPlaylistInfo as any,
  // 兼容旧版 MusicFree 的方法名
  getMusicSheetInfo: getPlaylistInfo as any,
  getTopLists: getTopLists as any,
  getTopListDetail: getTopListDetail as any,
  getRecommendPlaylistTags: getRecommendPlaylistTags as any,
  getRecommendPlaylistsByTag: getRecommendPlaylistsByTag as any,
  importMusicItem: importMusicItem as any,
  importPlaylist: importPlaylist as any,
  importMusicSheet: importPlaylist as any,
};

export default pluginInstance;
