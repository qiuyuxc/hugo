import { parse } from 'smol-toml';
import source from '../../../../hugo.toml?raw';

export const siteParams = parse(source).params as Record<string, unknown>;
