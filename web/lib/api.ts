import type { Ambulance, ApiErrorBody, Booking, BookingStatus, CreateBookingInput } from './types';

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Array<{ path: string; message: string }> = [],
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'network', `Can't reach the dispatch API at ${API_URL}. Is it running?`);
  }
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return body as T;
}

export const api = {
  activeBookings: () =>
    request<{ data: Booking[] }>(
      '/bookings?status=requested,assigned,en_route,at_pickup,to_hospital&pageSize=100',
    ).then((r) => r.data),
  recentClosed: () =>
    request<{ data: Booking[]; pagination: { total: number } }>('/bookings?status=completed,cancelled&sort=recent&pageSize=8'),
  ambulances: () => request<{ data: Ambulance[] }>('/ambulances').then((r) => r.data),
  createBooking: (input: CreateBookingInput) =>
    request<Booking>('/bookings', { method: 'POST', body: JSON.stringify(input) }),
  assign: (id: number) => request<Booking>(`/bookings/${id}/assign`, { method: 'POST' }),
  advance: (id: number, status?: BookingStatus) =>
    request<Booking>(`/bookings/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(status ? { status } : {}),
    }),
};
