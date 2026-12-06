import { readFileSync } from 'node:fs';
import { parse } from 'smol-toml';

const config = parse(readFileSync(new URL('../../../../hugo.toml', import.meta.url), 'utf8'));
const params = config.params as { author?: { avatar?: string } } | undefined;

export const localAvatar = '/hero/avatar.jpg';
export const authorAvatar = params?.author?.avatar?.trim() || localAvatar;
