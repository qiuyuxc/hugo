import { handleFeedback } from '../feedback.js';

export const onRequest = context => handleFeedback(context, { lookup: true });
