export interface Transport {
  request<T>(method: string, path: string, body?: unknown): Promise<T>;
}

export const API_BASE = '/api/v1';

/** 2단계 백엔드 연결용. 경로/본문은 mock transport 와 동일하다. */
export const httpTransport: Transport = {
  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(API_BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'include',
    });
    if (!res.ok) {
      const msg = await res.json().then((b) => b?.message as string | undefined).catch(() => undefined);
      throw Object.assign(new Error(msg ?? `${res.status} ${res.statusText}`), { status: res.status });
    }
    return (await res.json()) as T;
  },
};
