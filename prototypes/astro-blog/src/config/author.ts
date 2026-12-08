import { siteParams } from './hugo';

const author = siteParams.author as { avatar?: string } | undefined;

export const localAvatar = '/hero/avatar.jpg';
export const authorAvatar = author?.avatar?.trim() || localAvatar;
