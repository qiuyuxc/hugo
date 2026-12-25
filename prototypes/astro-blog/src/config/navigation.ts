export interface NavigationLink {
  label: string;
  href: string;
  external?: boolean;
  icon?: string;
}

export const primaryLinks: NavigationLink[] = [
  { label: '首页', href: '/', icon: 'home' },
  { label: '文章', href: '/posts/', icon: 'book' },
  { label: '归档', href: '/archives/', icon: 'archive' },
  { label: '分类', href: '/categories/', icon: 'grid' },
  { label: '动态', href: '/memos/', icon: 'message' },
  { label: '友链', href: '/links/', icon: 'link' }
];

export const siteServiceLinks = [
  { label: '下载 App', href: '/app/', icon: 'download' },
  { label: '站点状态', href: '/status/', icon: 'activity' },
  { label: '问题反馈', href: '/feedback/', icon: 'message' }
] satisfies NavigationLink[];

export const moreLinks: NavigationLink[] = [
  ...siteServiceLinks,
  { label: '关于', href: '/about/', icon: 'book' },
  { label: 'GitHub', href: 'https://github.com/qiuyuxc', external: true, icon: 'github' },
  { label: '随机图片', href: 'https://pic.kukie.cn/', external: true, icon: 'diagonal' }
];
