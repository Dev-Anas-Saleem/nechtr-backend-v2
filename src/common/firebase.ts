import { applicationDefault, cert, getApps, initializeApp, type App } from 'firebase-admin/app';

import type { Env } from '../config/env.js';

/** The process's one Firebase Admin app (sign-in verification, push). Created on first use. */
export function getFirebaseApp(env: Env): App {
  return (
    getApps().find((app) => app.name === 'nechtr') ??
    initializeApp(
      {
        projectId: env.FIREBASE_PROJECT_ID,
        credential: env.FIREBASE_SERVICE_ACCOUNT_JSON
          ? cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as Record<string, string>)
          : applicationDefault(),
      },
      'nechtr',
    )
  );
}
