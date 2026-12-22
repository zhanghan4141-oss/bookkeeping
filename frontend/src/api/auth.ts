import api from './client';

export const authApi = {
  register: (data: { email: string; password: string; nickname: string }) =>
    api.post('/auth/register', data),
  login: (data: { email: string; password: string }) =>
    api.post('/auth/login', data),
  me: () => api.get('/auth/me'),
  updateProfile: (data: { nickname?: string; avatarUrl?: string | null }) =>
    api.patch('/auth/me', data),
};
