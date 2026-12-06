export function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

export async function readJson(message, limit) {
  if (Number(message.headers.get('Content-Length')) > limit) {
    await message.body?.cancel();
    throw new RangeError('JSON body exceeds the size limit');
  }
  const reader = message.body?.getReader();
  if (!reader) throw new SyntaxError('Missing JSON body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > limit) throw new RangeError('JSON body exceeds the size limit');
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
