import { formatDueForZone, type Due } from '@dream-stream/contracts';

/**
 * `ngsw` push payload (ADR-33 §6): `notification.title` makes the service
 * worker show it; `data.onActionClick.default` focuses or opens the app at
 * a relative same-origin deep link (never an absolute URL).
 */

export const NOTIFICATION_ICON = '/icons/icon-192-any-purple-v2.png';
export const NOTIFICATION_TITLE_MAX = 40;
export const NOTIFICATION_TEXT_MAX = 120;

// C0/C1 controls and bidi overrides/isolates/marks never reach a lock screen.
const UNSAFE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** Single line, no controls or bidi characters, at most `max` code points. */
export function notificationText(value: string, max: number): string {
  const clean = value.replace(UNSAFE, ' ').replace(/\s+/gu, ' ').trim();
  const points = Array.from(clean);
  return points.length <= max
    ? clean
    : `${points
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

/** Relative deep link the app accepts (`/?open-stream=…&open-entry=…`). */
export function reminderDeepLink(streamId: string, entryId: string): string {
  return `/?open-stream=${encodeURIComponent(streamId)}&open-entry=${encodeURIComponent(entryId)}`;
}

export interface ReminderNotificationInput {
  readonly streamId: string;
  readonly entryId: string;
  readonly streamName: string;
  readonly text: string;
  readonly due: Due;
  /** The subscription's device zone, for the due's wall time. */
  readonly zone: string;
  readonly timestampMs: number;
}

export function reminderNotification(input: ReminderNotificationInput) {
  return {
    notification: {
      title: notificationText(input.streamName, NOTIFICATION_TITLE_MAX),
      body: `${notificationText(input.text, NOTIFICATION_TEXT_MAX)} – fällig ${formatDueForZone(input.due, input.zone)}`,
      tag: `dsl-entry-${input.entryId}`,
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_ICON,
      timestamp: input.timestampMs,
      data: {
        streamId: input.streamId,
        entryId: input.entryId,
        onActionClick: {
          default: {
            operation: 'focusLastFocusedOrOpen',
            url: reminderDeepLink(input.streamId, input.entryId),
          },
        },
      },
    },
  };
}

export function testNotification(timestampMs: number) {
  return {
    notification: {
      title: 'Dream Stream',
      body: 'Testbenachrichtigung: Benachrichtigungen auf diesem Gerät funktionieren.',
      tag: 'dsl-test',
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_ICON,
      timestamp: timestampMs,
      data: {
        onActionClick: {
          default: { operation: 'focusLastFocusedOrOpen', url: '/' },
        },
      },
    },
  };
}
