import type { Item, Movement, User } from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* respostas sem corpo */
  }
  if (!res.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error: unknown }).error)
        : `Erro ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return body as T;
}

const post = <T>(path: string, data?: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(data ?? {}) });

export const api = {
  me: () => request<{ user: User | null; hasUsers: boolean }>('/auth/me'),
  login: (name: string, password: string) => post<{ user: User }>('/auth/login', { name, password }),
  register: (name: string, password: string) => post<{ user: User }>('/auth/register', { name, password }),
  logout: () => post<{ ok: true }>('/auth/logout'),

  items: () => request<Item[]>('/items'),
  createItem: (data: { name: string; category: string; qty: number; min: number | null; unit: string; note: string }) =>
    post<Item>('/items', data),
  updateItem: (id: number, data: { name: string; category: string; min: number | null; unit: string; note: string }) =>
    request<Item>(`/items/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  adjust: (id: number, delta: number, note?: string) =>
    post<{ item: Item; realDelta: number }>(`/items/${id}/adjust`, { delta, note: note ?? '' }),

  movements: () => request<Movement[]>('/movements'),
};
