import api from './client';

export const authApi = {
  register: (data: { email: string; password: string; nickname: string }) =>
    api.post('/auth/register', data),
  login: (data: { email: string; password: string }) =>
    api.post('/auth/login', data),
  me: () => api.get('/auth/me'),
  updateProfile: (data: { nickname?: string; avatarUrl?: string | null }) =>
    api.patch('/auth/me', data),
  changePassword: (data: { oldPassword: string; newPassword: string }) =>
    api.patch('/auth/me/password', data),
  forgotPassword: (email: string) => api.post('/auth/forgot-password', { email }),
  resetPassword: (data: { email: string; code: string; newPassword: string }) =>
    api.post('/auth/reset-password', data),
};
