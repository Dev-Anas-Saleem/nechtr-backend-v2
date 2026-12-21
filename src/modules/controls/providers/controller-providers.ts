import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { AppError } from '../../../common/errors/app-error.js';
import { APP_ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { ControllerProvider } from './controller-provider.js';
import { FakeControllerProvider } from './fake-controller.provider.js';

/**
 * The controller makers Nechtr can talk to. Add a brand by writing a ControllerProvider for its
 * cloud and listing it here when its credentials are set. The fake one is there everywhere but
 * production.
 */
@Injectable()
export class ControllerProviders {
  private readonly providers = new Map<string, ControllerProvider>();

  constructor(@Inject(APP_ENV) env: Env) {
    if (env.NODE_ENV !== 'production') {
      this.add(new FakeControllerProvider());
    }
  }

  list(): ControllerProvider[] {
    return [...this.providers.values()];
  }

  has(id: string): boolean {
    return this.providers.has(id);
  }

  /** 422 `provider_not_available` when the brand is unknown or not set up here. */
  get(id: string): ControllerProvider {
    const provider = this.providers.get(id);

    if (!provider) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'provider_not_available',
        `Controllers from "${id}" can't be linked here yet`,
      );
    }

    return provider;
  }

  private add(provider: ControllerProvider): void {
    this.providers.set(provider.id, provider);
  }
}
