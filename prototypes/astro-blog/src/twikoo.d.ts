declare module 'twikoo' {
  export function init(options: {
    el: HTMLElement;
    envId: string;
    path: string;
    href?: string;
    lang: string;
  }): Promise<void>;
}
