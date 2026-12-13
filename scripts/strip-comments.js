#!/usr/bin/env node
/**
 * 构建后处理：删除 parcel 产物中的所有注释。
 *
 * 说明：
 * - parcel 对本项目的 library target（includeNodeModules:false）默认跳过压缩，
 *   因此 JSDoc/行注释会原样保留在 dist 里。此脚本在构建后统一清除。
 * - 使用 parcel 自带的 @swc/core；只去注释与多余空白（compress/mangle 均关闭），
 *   不改写变量名、不做语法降级，保证产物仍可被 MusicFree 的 JS/Hermes 沙箱解析。
 * - 字符串里的 `//`（如 http://192.168.0.8:8080/）是内容不是注释，会被保留。
 * - 幂等：可重复执行；失败时保留原产物，不破坏构建结果。
 */
const fs = require("fs");
const path = require("path");
const swc = require("@swc/core");

const root = path.resolve(__dirname, "..");
const pkg = require(path.join(root, "package.json"));
const target = path.resolve(root, pkg.main || "dist/go-music-dl-plugin.js");

if (!fs.existsSync(target)) {
  console.error("[strip-comments] 找不到产物: " + target);
  process.exit(1);
}

const before = fs.readFileSync(target, "utf8");

let after;
try {
  after = swc.minifySync(before, {
    compress: false,
    mangle: false,
    format: { comments: false },
  }).code;
} catch (e) {
  console.error("[strip-comments] 处理失败，已保留原产物: " + (e && e.message ? e.message : e));
  process.exit(1);
}

// 原子写入：先写临时文件，成功后再替换，避免中途失败损坏产物
const tmp = target + ".tmp";
try {
  fs.writeFileSync(tmp, after, "utf8");
  fs.renameSync(tmp, target);
} catch (e) {
  console.error("[strip-comments] 写入失败: " + (e && e.message ? e.message : e));
  try { fs.unlinkSync(tmp); } catch (_) {}
  process.exit(1);
}

const kb = function (s) { return (Buffer.byteLength(s, "utf8") / 1024).toFixed(2) + " KiB"; };
console.log("[strip-comments] 注释已清除: " + kb(before) + " -> " + kb(after));
