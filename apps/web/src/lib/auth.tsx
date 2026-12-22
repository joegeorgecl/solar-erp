import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post, token } from './api';
import type { Me } from './types';

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/auth/me'), enabled: !!token.get(), retry: false, staleTime: 60_000 });
}

export function useCan() {
  const { data } = useMe();
  return (...keys: string[]) => keys.some((k) => data?.permissions?.includes(k));
}

export function useLogin() {
  const qc = useQueryClient();
  return async (email: string, password: string) => {
    const { token: t } = await post<{ token: string }>('/auth/login', { email, password });
    token.set(t);
    qc.clear();
    return qc.fetchQuery({ queryKey: ['me'], queryFn: () => get<Me>('/auth/me') });
  };
}

export function useLogout() {
  const qc = useQueryClient();
  return () => {
    token.clear();
    qc.clear();
    location.href = '/login';
  };
}
