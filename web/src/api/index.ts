import type { components, operations, paths } from './schema';

export type { components, operations, paths };

export type UserRead = components['schemas']['UserRead'];
export type UserOut = UserRead;
export type UserUpdate = components['schemas']['UserUpdate'];
export type UpdateMeRequest = UserUpdate;

export type AuthResponse = components['schemas']['AuthResponse'];
export type RegisterRequest = components['schemas']['RegisterRequest'];
export type LoginRequest = components['schemas']['LoginRequest'];
export type ChangePasswordRequest = components['schemas']['ChangePasswordRequest'];
export type ForgotPasswordRequest = components['schemas']['ForgotPasswordRequest'];
export type ResetPasswordRequest = components['schemas']['ResetPasswordRequest'];
export type MessageResponse = components['schemas']['MessageResponse'];

export type ErrorBody = components['schemas']['ErrorBody'];
export type ErrorEnvelope = components['schemas']['ErrorEnvelope'];
export type ErrorResponse = ErrorEnvelope;

export type HealthResponse = components['schemas']['HealthResponse'];
export type VersionResponse = components['schemas']['VersionResponse'];
