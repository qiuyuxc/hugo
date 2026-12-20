import { canonicalUrlKey, makeBranchSlug } from './friend-schema.js';

const GITHUB_API_BASE = 'https://api.github.com';
const FRIENDS_FILE_PATH = 'data/friends.json';
const REPO_SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_NAME = /^[A-Za-z0-9._/-]{1,100}$/;

export class GitHubApplyError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function base64EncodeUtf8(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64DecodeUtf8(encoded) {
  const binary = atob(String(encoded).replace(/\s+/g, ''));
  const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

export function parseGitHubConfig(env) {
  const owner = env.FRIEND_APPLY_GITHUB_OWNER?.trim() || env.GITHUB_OWNER?.trim() || 'qiuyuxc';
  const repo = env.FRIEND_APPLY_GITHUB_REPO?.trim() || env.GITHUB_REPO?.trim() || 'hugo';
  const token = env.FRIEND_APPLY_GITHUB_TOKEN?.trim() || env.GITHUB_TOKEN?.trim() || '';
  const baseBranch = env.FRIEND_APPLY_GITHUB_BASE_BRANCH?.trim() || env.GITHUB_BASE_BRANCH?.trim() || 'master';
  if (!REPO_SEGMENT.test(owner) || !REPO_SEGMENT.test(repo) || !BRANCH_NAME.test(baseBranch) || !token) {
    return null;
  }
  return { owner, repo, token, baseBranch };
}

async function githubFetch(config, path, { method = 'GET', body } = {}) {
  const headers = new Headers({
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${config.token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'kukie-blog-friend-apply/1.0',
  });
  if (body !== undefined) headers.set('Content-Type', 'application/json');

  const response = await fetch(new URL(path, GITHUB_API_BASE), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });

  const data = await response.json().catch(() => null);
  return { response, data };
}

function escapeMarkdownCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function buildPrBody(entry, meta) {
  const lines = [
    `<!-- friend-url: ${meta.canonicalKey} -->`,
    ...(meta.backlinkPage ? [`<!-- backlink-page: ${meta.backlinkPage} -->`] : []),
    '## 友链申请信息',
    '',
    '| 字段 | 内容 |',
    '| --- | --- |',
    `| 站点名称 | ${escapeMarkdownCell(entry.name)} |`,
    `| 站点地址 | ${escapeMarkdownCell(entry.url)} |`,
    `| 头像地址 | ${escapeMarkdownCell(entry.avatar)} |`,
    `| 站点简介 | ${escapeMarkdownCell(entry.description)} |`,
  ];
  if (meta.backlinkPage) {
    lines.push(`| 友链所在页 | ${escapeMarkdownCell(meta.backlinkPage)} |`);
  }
  lines.push(
    '',
    '### 头像预览',
    '',
    `<img src="${entry.avatar.replace(/"/g, '&quot;')}" alt="${entry.name.replace(/"/g, '&quot;')}" width="64" height="64" />`,
  );
  if (meta.note) {
    lines.push('', '### 申请人补充说明', '', meta.note);
  }
  lines.push(
    '',
    '---',
    '_由博客站内友链申请表单自动创建。等待 GitHub Actions 体检完成后，确认无误直接点击 **Merge pull request** 即可上线。_',
  );
  return lines.join('\n');
}

export async function createFriendLinkPullRequest(config, entry, meta) {
  const { owner, repo, baseBranch } = config;
  const repoPrefix = `/repos/${owner}/${repo}`;

  const refRes = await githubFetch(config, `${repoPrefix}/git/ref/heads/${encodeURIComponent(baseBranch)}`);
  if (!refRes.response.ok || !refRes.data?.object?.sha) {
    throw new GitHubApplyError(502, 'github_ref_failed', '暂时无法读取仓库主分支信息，请稍后重试。');
  }
  const baseSha = refRes.data.object.sha;

  const fileRes = await githubFetch(
    config,
    `${repoPrefix}/contents/${FRIENDS_FILE_PATH}?ref=${encodeURIComponent(baseBranch)}`,
  );
  if (!fileRes.response.ok || typeof fileRes.data?.content !== 'string' || typeof fileRes.data?.sha !== 'string') {
    throw new GitHubApplyError(502, 'github_file_failed', '暂时无法读取现有友链数据，请稍后重试。');
  }

  let friends;
  try {
    friends = JSON.parse(base64DecodeUtf8(fileRes.data.content));
    if (!Array.isArray(friends)) throw new Error('friends.json is not an array');
  } catch {
    throw new GitHubApplyError(502, 'github_file_invalid', '仓库友链数据格式异常，请联系博主处理。');
  }

  const duplicate = friends.find(item => {
    try {
      return canonicalUrlKey(item.url) === meta.canonicalKey;
    } catch {
      return false;
    }
  });
  if (duplicate) {
    throw new GitHubApplyError(409, 'already_exists', '该站点已经在友链列表中，无需重复申请。');
  }

  const pullsRes = await githubFetch(config, `${repoPrefix}/pulls?state=open&per_page=100`);
  if (pullsRes.response.ok && Array.isArray(pullsRes.data)) {
    const marker = `<!-- friend-url: ${meta.canonicalKey} -->`;
    const existingPr = pullsRes.data.find(
      pr => typeof pr.head?.ref === 'string' && pr.head.ref.startsWith('friend-apply/') && typeof pr.body === 'string' && pr.body.includes(marker),
    );
    if (existingPr) {
      throw new GitHubApplyError(409, 'pr_pending', '该站点已有待审批的友链申请，请耐心等待博主合并。', {
        pr: { number: existingPr.number, url: existingPr.html_url, title: existingPr.title },
      });
    }
  }

  const branch = makeBranchSlug(entry.url);
  const createBranchRes = await githubFetch(config, `${repoPrefix}/git/refs`, {
    method: 'POST',
    body: { ref: `refs/heads/${branch}`, sha: baseSha },
  });
  if (!createBranchRes.response.ok) {
    throw new GitHubApplyError(502, 'github_branch_failed', '创建申请分支失败，请稍后重试。');
  }

  const updatedFriends = [...friends, entry];
  const nextContent = `${JSON.stringify(updatedFriends, null, 2)}\n`;
  const commitRes = await githubFetch(config, `${repoPrefix}/contents/${FRIENDS_FILE_PATH}`, {
    method: 'PUT',
    body: {
      message: `feat(friends): add ${entry.name}`,
      content: base64EncodeUtf8(nextContent),
      sha: fileRes.data.sha,
      branch,
    },
  });
  if (!commitRes.response.ok) {
    throw new GitHubApplyError(502, 'github_commit_failed', '写入友链申请数据失败，请稍后重试。');
  }

  const title = `友链申请：${entry.name}`;
  const prRes = await githubFetch(config, `${repoPrefix}/pulls`, {
    method: 'POST',
    body: {
      title,
      head: branch,
      base: baseBranch,
      body: buildPrBody(entry, meta),
    },
  });
  if (!prRes.response.ok || !prRes.data?.number || !prRes.data?.html_url) {
    throw new GitHubApplyError(502, 'github_pr_failed', '提交友链审批单失败，请稍后重试。');
  }

  await githubFetch(config, `${repoPrefix}/issues/${prRes.data.number}/labels`, {
    method: 'POST',
    body: { labels: ['friend-link'] },
  }).catch(() => {});

  return {
    number: prRes.data.number,
    url: prRes.data.html_url,
    title: prRes.data.title ?? title,
    branch,
  };
}
