/**
 * Bootstrap OpenAPI TypeScript definitions for House v1 (Phase 1 + Auth).
 * Regenerated automatically from `backend/openapi.json` via `pnpm gen:api`.
 */

export interface paths {
  '/api/v1/auth/register': {
    post: operations['auth_register'];
  };
  '/api/v1/auth/login': {
    post: operations['auth_login'];
  };
  '/api/v1/auth/refresh': {
    post: operations['auth_refresh'];
  };
  '/api/v1/auth/logout': {
    post: operations['auth_logout'];
  };
  '/api/v1/auth/change-password': {
    post: operations['auth_change_password'];
  };
  '/api/v1/auth/forgot-password': {
    post: operations['auth_forgot_password'];
  };
  '/api/v1/auth/reset-password': {
    post: operations['auth_reset_password'];
  };
  '/api/v1/me': {
    get: operations['me_get'];
    patch: operations['me_patch'];
  };
  '/api/v1/health': {
    get: operations['health_get'];
  };
  '/api/v1/version': {
    get: operations['version_get'];
  };
}

export interface components {
  schemas: {
    UserOut: {
      id: string;
      email: string;
      name: string;
      phone?: string | null;
      roles: string[];
      is_active: boolean;
      created_at: string;
      updated_at: string;
      last_login_at?: string | null;
    };
    AuthResponse: {
      user: components['schemas']['UserOut'];
      access_token: string;
      expires_in: number;
      refresh_token?: string | null;
    };
    RegisterRequest: {
      email: string;
      password: string;
      name: string;
      phone?: string | null;
    };
    LoginRequest: {
      email: string;
      password: string;
    };
    ChangePasswordRequest: {
      current_password: string;
      new_password: string;
    };
    ForgotPasswordRequest: {
      email: string;
    };
    ResetPasswordRequest: {
      token: string;
      new_password: string;
    };
    UpdateMeRequest: {
      name?: string;
      phone?: string | null;
    };
    MessageResponse: {
      message: string;
    };
    ErrorDetailField: {
      loc: (string | number)[];
      msg: string;
    };
    ErrorBody: {
      code: string;
      message: string;
      details?: {
        fields?: components['schemas']['ErrorDetailField'][];
        [key: string]: unknown;
      };
      request_id?: string;
    };
    ErrorResponse: {
      error: components['schemas']['ErrorBody'];
    };
    HealthResponse: {
      status: string;
      db?: string;
      storage?: string;
    };
    VersionResponse: {
      version: string;
      env?: string;
    };
  };
}

export interface operations {
  auth_register: {
    requestBody: {
      content: {
        'application/json': components['schemas']['RegisterRequest'];
      };
    };
    responses: {
      201: {
        content: {
          'application/json': components['schemas']['AuthResponse'];
        };
      };
      409: {
        content: {
          'application/json': components['schemas']['ErrorResponse'];
        };
      };
      422: {
        content: {
          'application/json': components['schemas']['ErrorResponse'];
        };
      };
    };
  };
  auth_login: {
    requestBody: {
      content: {
        'application/json': components['schemas']['LoginRequest'];
      };
    };
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['AuthResponse'];
        };
      };
      401: {
        content: {
          'application/json': components['schemas']['ErrorResponse'];
        };
      };
      429: {
        content: {
          'application/json': components['schemas']['ErrorResponse'];
        };
      };
    };
  };
  auth_refresh: {
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['AuthResponse'];
        };
      };
      401: {
        content: {
          'application/json': components['schemas']['ErrorResponse'];
        };
      };
    };
  };
  auth_logout: {
    responses: {
      204: {
        content: never;
      };
    };
  };
  auth_change_password: {
    requestBody: {
      content: {
        'application/json': components['schemas']['ChangePasswordRequest'];
      };
    };
    responses: {
      204: {
        content: never;
      };
    };
  };
  auth_forgot_password: {
    requestBody: {
      content: {
        'application/json': components['schemas']['ForgotPasswordRequest'];
      };
    };
    responses: {
      202: {
        content: {
          'application/json': components['schemas']['MessageResponse'];
        };
      };
    };
  };
  auth_reset_password: {
    requestBody: {
      content: {
        'application/json': components['schemas']['ResetPasswordRequest'];
      };
    };
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['MessageResponse'];
        };
      };
    };
  };
  me_get: {
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['UserOut'];
        };
      };
    };
  };
  me_patch: {
    requestBody: {
      content: {
        'application/json': components['schemas']['UpdateMeRequest'];
      };
    };
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['UserOut'];
        };
      };
    };
  };
  health_get: {
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['HealthResponse'];
        };
      };
    };
  };
  version_get: {
    responses: {
      200: {
        content: {
          'application/json': components['schemas']['VersionResponse'];
        };
      };
    };
  };
}
