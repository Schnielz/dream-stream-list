import { bootstrapApplication } from '@angular/platform-browser';
import { applyAccent, browserStorage, readStoredAccent } from './app/accent';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { captureInvitationFromLocation } from './app/invitation-inbox';
import { initializeTheme } from './app/theme';

// #195: the device's accent colour before the first render (also on the
// login screen), so the app never flashes in violet first. Here instead of
// an inline script in index.html: one palette list, no CSP exception needed.
applyAccent(document, readStoredAccent(browserStorage()));
initializeTheme(document);

// ADR-30 §2: take an invitation token out of the address bar before anything
// else runs; it stays in memory only.
captureInvitationFromLocation();

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
