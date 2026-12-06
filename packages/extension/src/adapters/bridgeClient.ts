import { randomUuid } from '@earsub/core';

export function callPageBridge<T>(
  action: 'GET_TWITTER_HINTS' | 'GET_YOUTUBE_SUBTITLES' | 'GET_BILIBILI_SUBTITLES',
  payload?: Record<string, unknown>,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const requestId = randomUuid();

    const onMessage = (event: MessageEvent) => {
      if (
        event.source !== window ||
        event.data?.source !== 'EARSUB_BRIDGE' ||
        event.data?.requestId !== requestId
      ) {
        return;
      }
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(event.data.result as T);
    };

    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error(`Page bridge request timed out (${action}).`));
    }, timeoutMs);

    window.addEventListener('message', onMessage);
    window.postMessage(
      {
        source: 'EARSUB_CONTENT',
        requestId,
        action,
        payload,
      },
      '*',
    );
  });
}
