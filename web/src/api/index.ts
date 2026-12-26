import type { components, paths } from './schema';

export type { components, paths };

export type UserOut = components['schemas']['UserOut'];
export type AuthResponse = components['schemas']['AuthResponse'];
export type RegisterRequest = components['schemas']['RegisterRequest'];
export type LoginRequest = components['schemas']['LoginRequest'];
export type ChangePasswordRequest = components['schemas']['ChangePasswordRequest'];
export type ForgotPasswordRequest = components['schemas']['ForgotPasswordRequest'];
export type ResetPasswordRequest = components['schemas']['ResetPasswordRequest'];
export type UpdateMeRequest = components['schemas']['UpdateMeRequest'];
export type ErrorBody = components['schemas']['ErrorBody'];
export type ErrorResponse = components['schemas']['ErrorResponse'];
export type HealthResponse = components['schemas']['HealthResponse'];
export type VersionResponse = components['schemas']['VersionResponse'];
