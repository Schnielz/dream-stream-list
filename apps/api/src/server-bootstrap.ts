import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildApp } from './app.js';
import { httpPreviewBackend } from './link-preview/backend.js';
import { formatSafeErrorForConsole } from './safe-error.js';
import { readRuntimeSecurityConfig } from './runtime-config.js';
import { openStorage } from './storage/index.js';
import { readListenConfig } from './listen-config.js';
import { ImageIdReservations } from './images/admission.js';
import { ImageCleaner } from './images/cleaner.js';
import { httpMediaBackend } from './images/media-backend.js';
import { readInternalKey } from './media/config.js';

export interface ServerBootstrapDependencies {
  readonly mkdirSync: typeof mkdirSync;
  readonly dirname: typeof dirname;
  readonly resolve: typeof resolve;
  readonly buildApp: typeof buildApp;
  readonly readRuntimeSecurityConfig: typeof readRuntimeSecurityConfig;
  readonly openStorage: typeof openStorage;
}

export interface ServerBootstrapOptions {
  readonly console?: Pick<Console, 'error' | 'log'>;
  readonly dependencies?: Partial<ServerBootstrapDependencies>;
  readonly environment?: NodeJS.ProcessEnv;
  readonly setExitCode?: (exitCode: number) => void;
}

const productionDependencies: ServerBootstrapDependencies = {
  mkdirSync,
  dirname,
  resolve,
  buildApp,
  readRuntimeSecurityConfig,
  openStorage,
};

export async function startServer(
  options: ServerBootstrapOptions = {},
): Promise<void> {
  const dependencies = { ...productionDependencies, ...options.dependencies };
  const output = options.console ?? console;
  const environment = options.environment ?? process.env;
  const setExitCode =
    options.setExitCode ??
    ((exitCode) => {
      process.exitCode = exitCode;
    });
  let app: ReturnType<typeof buildApp>;

  try {
    const listenConfig = readListenConfig(environment);
    const runtimeSecurityConfig =
      dependencies.readRuntimeSecurityConfig(environment);
    const databasePath = dependencies.resolve(
      environment['DREAM_STREAM_DATABASE_PATH'] ?? 'data/dream-stream.sqlite',
    );
    dependencies.mkdirSync(dependencies.dirname(databasePath), {
      recursive: true,
    });
    const previewOrigin = environment['DREAM_STREAM_LINK_PREVIEW_ORIGIN'];
    // ADR-31: the media service is optional; without it image bytes answer
    // 503. Its key comes from a secret file and is checked before storage.
    const mediaOrigin = environment['DREAM_STREAM_MEDIA_ORIGIN'];
    const media = mediaOrigin
      ? httpMediaBackend(mediaOrigin, readInternalKey(environment))
      : undefined;
    const reservations = new ImageIdReservations();
    const storage = dependencies.openStorage({ databasePath });
    app = dependencies.buildApp({
      storage,
      ...runtimeSecurityConfig,
      ...(previewOrigin
        ? { linkPreview: httpPreviewBackend(previewOrigin) }
        : {}),
      images: { ...(media ? { media } : {}), reservations },
    });
    let stopCleaner = () => {};
    const cleaner = media
      ? new ImageCleaner({ storage, media, reservations })
      : undefined;
    app.addHook('onClose', (_instance, done) => {
      stopCleaner();
      done();
    });

    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        void app.close().catch((error: unknown) => {
          output.error(
            formatSafeErrorForConsole('Application shutdown failed.', error),
          );
          setExitCode(1);
        });
      });
    }

    await app.listen(listenConfig);
    output.log(app.server.address());
    if (cleaner) stopCleaner = cleaner.start();
  } catch (error: unknown) {
    output.error(formatSafeErrorForConsole('Server startup failed.', error));
    setExitCode(1);
  }
}
