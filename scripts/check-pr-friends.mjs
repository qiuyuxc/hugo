import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalUrlKey, validateFriendsList } from '../functions/_lib/friend-schema.js';
import { buildPrCheckCard, sendFeishuRelay } from './lib/feishu-relay.mjs';
import { checkAvatar, checkBacklink, checkSite } from './lib/friend-net-check.mjs';

export function extractBacklinkPageFromPrBody(body) {
  if (typeof body !== 'string') return '';
  const match = body.match(/<!--\s*backlink-page:\s*(https?:\/\/[^\s>]+)\s*-->/i);
  return match ? match[1].trim() : '';
}

export function diffAddedOrModifiedFriends(baseList, headList) {
  const baseMap = new Map();
  for (const item of baseList) {
    try {
      baseMap.set(canonicalUrlKey(item.url), JSON.stringify(item));
    } catch {}
  }
  return headList.filter(item => {
    try {
      const key = canonicalUrlKey(item.url);
      return !baseMap.has(key) || baseMap.get(key) !== JSON.stringify(item);
    } catch {
      return true;
    }
  });
}

export function renderPrReport({ schemaResult, results, targetDomains }) {
  const lines = [
    '<!-- friend-link-check-report -->',
    '## 友链自动体检报告',
    '',
  ];

  if (!schemaResult.ok) {
    lines.push('### ❌ 数据格式 / 去重校验失败（阻断合并）', '');
    for (const err of schemaResult.errors) lines.push(`- ${err}`);
    lines.push('');
    return { passed: false, markdown: lines.join('\n') };
  }

  if (results.length === 0) {
    lines.push('✅ `data/friends.json` 格式与去重校验通过，本次变更未检测到新增或修改的友链条目。');
    return { passed: true, markdown: lines.join('\n') };
  }

  let requiredPassed = true;
  lines.push(
    '| 站点名称 | 站点连通性（必检） | 头像有效性（必检） | 反链检测（仅提示） |',
    '| --- | --- | --- | --- |',
  );

  for (const r of results) {
    if (!r.site.ok || !r.avatar.ok) requiredPassed = false;
    const siteCol = r.site.ok ? `✅ HTTP ${r.site.status} (${r.site.elapsedMs}ms)` : `❌ ${r.site.error}`;
    const avatarCol = r.avatar.ok ? `✅ ${r.avatar.contentType}` : `❌ ${r.avatar.error}`;
    const backlinkCol = r.backlink.found ? `✅ 已检测到（${r.backlink.note}）` : `⚠️ ${r.backlink.note}`;
    lines.push(`| [${r.entry.name.replace(/\|/g, '\\|')}](${r.entry.url}) | ${siteCol} | ${avatarCol} | ${backlinkCol} |`);
  }

  lines.push(
    '',
    requiredPassed
      ? '### ✅ 必检项全部通过\n\n确认站点内容与头像无误后，直接点击 **Merge pull request** 即可上线。'
      : '### ❌ 存在必检失败项\n\n请检查上方标红的站点地址或头像链接，修正后重新触发检查。',
    '',
    `> 说明：反链检测目标域名为 \`${targetDomains.join(', ')}\`，仅作人工审核参考，不会阻断合入。`,
  );

  return { passed: requiredPassed, markdown: lines.join('\n') };
}

export async function runPrCheck({
  baseList,
  headList,
  prBody = '',
  targetDomains = ['www.kukie.cn', 'kukie.cn'],
  fetchImpl,
  lookupImpl,
  skipDnsCheck,
}) {
  const schemaResult = validateFriendsList(headList, { allowHttp: true });
  if (!schemaResult.ok) {
    const report = renderPrReport({ schemaResult, results: [], targetDomains });
    return { ...report, results: [] };
  }

  const changedEntries = diffAddedOrModifiedFriends(baseList, headList);
  const backlinkHint = extractBacklinkPageFromPrBody(prBody);
  const results = [];

  for (const entry of changedEntries) {
    const [site, avatar] = await Promise.all([
      checkSite(entry.url, { retries: 1, fetchImpl, lookupImpl, skipDnsCheck }),
      checkAvatar(entry.avatar, { retries: 1, fetchImpl, lookupImpl, skipDnsCheck }),
    ]);
    const backlink = await checkBacklink({
      siteUrl: entry.url,
      backlinkPage: changedEntries.length === 1 ? backlinkHint : '',
      homepageHtml: site.html,
      targetDomains,
      fetchImpl,
      lookupImpl,
      skipDnsCheck,
    });
    results.push({ entry, site, avatar, backlink });
  }

  const report = renderPrReport({ schemaResult, results, targetDomains });
  return { ...report, results };
}

function readBaseFriendsJson(rootDir, baseRef) {
  if (!baseRef) return [];
  try {
    const content = execFileSync('git', ['show', `${baseRef}:data/friends.json`], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function main() {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const reportOutArgIndex = process.argv.indexOf('--report-out');
  const reportOutPath = reportOutArgIndex >= 0 ? process.argv[reportOutArgIndex + 1] : '';

  const baseRef = process.env.PR_BASE_SHA || process.env.GITHUB_BASE_REF || '';
  const prBody = process.env.PR_BODY || '';
  const targetDomains = (process.env.BACKLINK_TARGET_DOMAINS || 'www.kukie.cn,kukie.cn')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const rawHead = fs.readFileSync(path.join(rootDir, 'data', 'friends.json'), 'utf8');
  let headList;
  try {
    headList = JSON.parse(rawHead);
  } catch (error) {
    const markdown = `<!-- friend-link-check-report -->\n## 友链自动体检报告\n\n❌ \`data/friends.json\` JSON 解析失败：${error.message}\n`;
    if (reportOutPath) fs.writeFileSync(reportOutPath, markdown, 'utf8');
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
    console.error(markdown);
    process.exit(1);
  }

  const baseList = readBaseFriendsJson(rootDir, baseRef);
  const { passed, markdown, results } = await runPrCheck({
    baseList,
    headList,
    prBody,
    targetDomains,
  });

  if (reportOutPath) fs.writeFileSync(reportOutPath, markdown, 'utf8');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  console.log(markdown);

  const feishuUrl = process.env.FEISHU_RELAY_URL?.trim();
  if (feishuUrl && results.length > 0 && process.env.NOTIFY_PR_TO_FEISHU !== 'false') {
    try {
      const card = buildPrCheckCard({
        repoName: process.env.GITHUB_REPOSITORY || 'qiuyuxc/hugo',
        prNumber: process.env.PR_NUMBER || '?',
        prTitle: process.env.PR_TITLE || '友链申请',
        prUrl: process.env.PR_URL || '',
        passed,
        results,
      });
      await sendFeishuRelay({
        url: feishuUrl,
        secret: process.env.FEISHU_RELAY_SECRET?.trim() || '',
        payload: card,
      });
      console.log('已通过飞书中转发送 PR 体检通知。');
    } catch (error) {
      console.warn(`飞书中转通知发送失败（不影响体检结果）：${error.message}`);
    }
  }

  if (!passed) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
