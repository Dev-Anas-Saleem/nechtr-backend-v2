export interface CompanyCamTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export interface CompanyCamCompany {
  id: string;
  name: string;
}

export interface CompanyCamProject {
  id: string;
  name: string;
  /** One line, or null when the project has no address. */
  address: string | null;
  photoCount: number | null;
  url: string | null;
  archived: boolean;
}

export interface CompanyCamPhoto {
  id: string;
  /** False while CompanyCam is still processing it, and for deleted photos. */
  usable: boolean;
  /** Where to download it, best version first. */
  urls: string[];
  takenBy: string | null;
  capturedAt: Date | null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Why a call failed:
 * - unauthorized: the token (or the code or refresh token) is not accepted
 * - not_found: no such record in this CompanyCam account
 * - rate_limited, unavailable: CompanyCam is busy or down; trying later can work
 * - too_large: the file is over the size limit
 * - rejected: CompanyCam refused the request; trying again won't help
 */
export type CompanyCamErrorCode =
  'unauthorized' | 'not_found' | 'rate_limited' | 'unavailable' | 'too_large' | 'rejected';

export class CompanyCamError extends Error {
  constructor(
    readonly code: CompanyCamErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CompanyCamError';
  }

  get retryable(): boolean {
    return this.code === 'rate_limited' || this.code === 'unavailable';
  }
}

/** What Nechtr uses of CompanyCam. Every failure is a CompanyCamError. */
export abstract class CompanyCamApi {
  /** False when this server has no CompanyCam client id and secret. */
  abstract readonly configured: boolean;

  /** The CompanyCam page where the contractor approves access. */
  abstract authorizeUrl(redirectUri: string, state: string): string;

  abstract exchangeCode(code: string, redirectUri: string): Promise<CompanyCamTokens>;

  /** The refresh token is replaced too; the old one must not be used again. */
  abstract refresh(refreshToken: string): Promise<CompanyCamTokens>;

  abstract currentCompany(token: string): Promise<CompanyCamCompany>;

  abstract searchProjects(
    token: string,
    query: { text?: string; cursor?: string; limit: number },
  ): Promise<Page<CompanyCamProject>>;

  abstract getProject(token: string, projectId: string): Promise<CompanyCamProject>;

  /** Newest first. */
  abstract listPhotos(
    token: string,
    projectId: string,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<Page<CompanyCamPhoto>>;

  abstract download(url: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array>;

  /** Returns the webhook's id. `secret` signs every delivery. */
  abstract createWebhook(token: string, url: string, secret: string): Promise<string>;

  abstract deleteWebhook(token: string, webhookId: string): Promise<void>;
}
