export interface NavigationLink {
  label: string;
  href: string;
  external?: boolean;
  description?: string;
  icon?: string;
}

export const primaryLinks: NavigationLink[] = [
  { label: '首页', href: '/', icon: 'home' },
  { label: '文章归档', href: '/archives/', icon: 'archive' },
  { label: '分类', href: '/categories/', icon: 'grid' },
  { label: '友链', href: '/links/', icon: 'link' }
];

export const navigationGroups: { label: string; links: NavigationLink[] }[] = [
  { label: '关于这里', links: [{ label: '关于', href: '/about/', description: '认识一下博主' }] },
  { label: '我的其他角落', links: [
    { label: 'GitHub', href: 'https://github.com/qiuyuxc', external: true, description: '项目与代码' },
    { label: '随机图片', href: 'https://pic.kukie.cn/', external: true, description: '一些喜欢的画面' }
  ] }
];
