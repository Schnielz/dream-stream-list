# Dream Stream List

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
![Self-hosted](https://img.shields.io/badge/hosting-self--hosted-6f42c1.svg)
![PWA](https://img.shields.io/badge/app-installable%20PWA-5a0fc8.svg)

**Your lists, but they feel like a chat.** ✨

Dream Stream List is what happens when a notes app and a messenger have a baby. Every list is a **stream**: you type into the box at the bottom, hit send, and your thought lands in the stream like a chat message. Except these messages can be ticked off, given a price, a due date, a reminder, a photo or a link, sorted into sections, searched, and shared with the people you live with.

Use it for groceries, gift ideas, packing lists, the clothes you bought this year, random 2 a.m. ideas, or the family to-do list everybody pretends not to see.

<p align="center">
  <img src="docs/readme/hero-overview.png" alt="Overview of all streams" width="260">
  &nbsp;
  <img src="docs/readme/hero-stream.png" alt="A stream with chat-like entries" width="260">
  &nbsp;
  <img src="docs/readme/hero-stream-dark.png" alt="The same stream in dark mode" width="260">
</p>

> [!IMPORTANT]
> **There is no public instance and no app store version.** Dream Stream List is a self-hosted app: you build it, deploy it and run it **on your own hardware** (a home server, a NAS, a small VPS). See [Run it yourself](#run-it-yourself).

> [!NOTE]
> The app's interface is available in **English and German**. It follows your browser's language on first use and can be changed any time in Settings.

## What it can do

### Notes as streams

A stream is a list that reads like a conversation. Type, send, done. Entries show up as bubbles, you can tick them off, drag them into a new order, add headings to split a stream into sections, and select several entries at once.

<p align="center"><img src="docs/readme/streams.gif" alt="Typing an entry with a price into a stream and ticking one off" width="300"></p>

Streams live on an overview page, sorted by recent activity. Each row shows the latest entry, when something last happened and how many entries are still open, so you often don't even have to open the list. Pin the important streams to the top, group others in folders, give them icons (emoji, colour or your own photo), and move finished ones to the archive without deleting them.

### Backgrounds

Every stream can have its own look: tap its name and pick a gradient or a subtle pattern such as waves, leaves or stars. The choice is personal and stays on your device, so nobody else has to live with your taste.

<p align="center">
  <img src="docs/readme/backgrounds.png" alt="Choosing a background for a stream" width="300">
</p>

### Formatting

Entries understand simple Markdown: **bold**, _italic_, ~~strikethrough~~ and lists. The formatting already shows while you type.

<p align="center">
  <img src="docs/readme/formatting.png" alt="A recipe with bold text and lists" width="300">
</p>

### Prices and sums per section

Add a price to any entry (EUR, USD, GBP or CHF), or just type it: `Jeans 49,99 €` is recognised automatically. Each heading shows the sum of its open entries, and selecting entries shows their total. Perfect for budgets, wish lists, or the honest answer to "how much did I spend on clothes in February?".

<p align="center">
  <img src="docs/readme/prices.png" alt="Clothes stream with monthly headings and a sum per month" width="300">
  &nbsp;
  <img src="docs/readme/prices-selection.png" alt="Selected entries with their total" width="300">
</p>

### Due dates and reminders

Give an entry a date (with or without a time), and let the app remind you with a push notification on your phone, right on time or a few minutes, hours or days before. Shared streams can carry a shared reminder, and everyone can add a personal one just for themselves.

<p align="center">
  <img src="docs/readme/reminders.png" alt="Entries with due dates and reminders" width="300">
  &nbsp;
  <img src="docs/readme/reminders-dialog.png" alt="Edit dialog with date and reminder" width="300">
</p>

### Images

Attach photos to an entry: the shirt you want, the plant you need to repot, the receipt you'll need later. Thumbnails show right in the stream, a tap opens them full screen.

<p align="center">
  <img src="docs/readme/images.png" alt="Entries with photo thumbnails" width="300">
  &nbsp;
  <img src="docs/readme/images-viewer.png" alt="Full-screen image viewer" width="300">
</p>

### Shared streams

Invite people to a stream and edit it together, just like a group chat. Invitations need to be accepted, and everyone sees who added what: your own entries sit tinted on the right, everyone else's on the left with their name.

<p align="center">
  <img src="docs/readme/shared.png" alt="A shared stream with entries from two people" width="300">
  &nbsp;
  <img src="docs/readme/shared-dialog.png" alt="Sharing dialog with members" width="300">
</p>

### Bring back deleted entries

Your thumb was faster than your brain? Undo a delete right away, or open the stream's deleted entries later: they can be restored for 7 days, including their photos.

<p align="center">
  <img src="docs/readme/restore.png" alt="Deleted entries that can be restored" width="300">
</p>

### Offline mode

No signal in the supermarket basement? Dream Stream List is an installable web app (PWA) that keeps a copy of your streams on the device. You can keep reading, add entries and tick things off; your changes wait in a queue and are sent as soon as you're back online.

<p align="center"><img src="docs/readme/offline.png" alt="The app while offline" width="300"></p>

### Full-text search

Search finds stream names instantly and searches the text of every entry in all your streams, with the matching words highlighted. A tap on a hit takes you straight to the entry.

<p align="center"><img src="docs/readme/search.gif" alt="Searching across all streams" width="300"></p>

### Links with previews

Paste a link and the entry shows a little preview card with title, description and image.

<p align="center"><img src="docs/readme/links.png" alt="Entries with link preview cards" width="300"></p>

### Share from other apps

With the app installed on Android, Dream Stream List appears in the share menu. Send links, text or photos from any other app straight into one stream, or into several at once.

<p align="center">
  <img src="docs/readme/share.png" alt="Saving a shared link to two streams at once" width="300">
</p>

### MCP server for AI agents

Dream Stream List comes with an [MCP server](packages/mcp-server/README.md), so AI assistants such as Claude, Codex or Hermes can work with your streams: "Put milk and eggs on the grocery list", "What's still open for the trip?", "Remind me about the dentist on Friday at 9".

Each agent gets its own token, created in the app's settings, with exactly the permissions you choose (read, create, check, edit, delete, and viewing photos), only for the streams you allow and with an expiry date if you like. You can revoke a token at any time.

<p align="center"><img src="docs/readme/mcp-tokens.png" alt="Agent token settings" width="300"></p>

### And a few more things

- Interface in English or German, following your browser's language (changeable in Settings)
- Light, dark or system theme with several accent colours
- An eye button that hides ticked-off entries
- Move entries between streams
- A short "What's new?" after each update
- Install it on your phone's home screen like a native app

## Run it yourself

Dream Stream List is built for **self-hosting**. There's no hosted service and no sign-up page somewhere on the internet: you run your own copy, and your lists stay on your own hardware.

What that means in practice:

1. **Build it.** The [`Dockerfile`](Dockerfile) builds two container images: `web` (the app, served by nginx) and `api` (the server, which also runs the helper services for link previews, images and push notifications).
2. **Deploy it.** [`ops/compose.production.yaml`](ops/compose.production.yaml) is a hardened Docker Compose reference setup showing how the services fit together. Adapt it to your machine; it is a template, not a one-click installer.
3. **Run it.** You'll want:
   - a machine that runs Docker (home server, NAS, small VPS)
   - **HTTPS** in front of it (a reverse proxy such as Caddy or nginx with a certificate); the app needs it for logins, offline mode and push notifications
   - an S3-compatible storage (for example MinIO) if you want images
   - outbound internet access for the link preview and push notification services, if you want those

You are responsible for your own instance: updates, backups (the data is a single SQLite database plus your image storage) and security. If that sounds like a fun weekend project, welcome! 🎉

Developers will find build commands, tests and architecture notes in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) (mostly in German).

## Contributing, security and license

- Ideas and bug reports are welcome as issues; please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
- Found a security issue? Please report it privately as described in [SECURITY.md](SECURITY.md).
- Licensed under the [Apache License 2.0](LICENSE), see also [NOTICE](NOTICE). If you redistribute or build on the code, include the license and `NOTICE` and mark modified files as changed.
