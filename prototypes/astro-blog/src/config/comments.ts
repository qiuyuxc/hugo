import { siteParams } from './hugo';

const twikoo = siteParams.twikoo as { envId?: string } | undefined;
export const commentEndpoint = twikoo?.envId?.trim() ?? '';
