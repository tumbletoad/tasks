# Notices

## Electron and Chromium

The window runs Electron, whose licence is `LICENSE` beside the app's binary; Chromium's and its
components' licences are in `LICENSES.chromium.html` there.

## The spelling dictionary

`en-US-10-1.bdic`, beside the window's `main.cjs`, is Chromium's American English Hunspell
dictionary as Electron publishes it (`hunspell_dictionaries.zip`), made from SCOWL. Its copyright
and licence notices are in `en-US-10-1.README.txt` beside it.

## The agent apps' marks

The agent apps' names and marks are their owners' trademarks (OpenAI, Anthropic and T3 Tools),
shown only to name their apps.

## T3 Code

Parts of the window follow T3 Code's desktop app (`apps/desktop`):

- The window's saved place (`src/rules.ts`, `boundsToOpen` and `readPlace`; `src/main.ts`,
  `savePlace`) is adapted from `src/window/DesktopWindow.ts` (`resolveInitialMainWindowBounds`, the
  normal bounds of a maximized window, minimized and full-screen windows keeping what was seen
  before) and the minimum size from `src/settings/DesktopAppSettings.ts`.
- The refusals of navigations, popups and permissions (`src/main.ts`, `web-contents-created`) follow
  `src/window/DesktopWindow.ts` (`setWindowOpenHandler`, `will-navigate`, the permission handler),
  and the same-origin rule (`src/rules.ts`, `onOrigin`) its `isSameOriginRendererNavigation`.
- A link handed to the person's default app from the window-open handler and `will-navigate`,
  with no wait for a click of its own (`src/main.ts`, `openOutside`), follows
  `src/window/DesktopWindow.ts`'s `setWindowOpenHandler`.
- The escaping of the Linux launcher entry's values and of its `Exec` argument
  (`packages/service/src/install/desktop.ts`, `escapeString` and `escapeExecArgument`) is
  `src/app/DesktopLinuxUrlHandler.ts`'s `escapeDesktopEntryString` and
  `escapeDesktopEntryExecArgument`.
- Setting the Linux desktop name before the app is ready (`src/main.ts`) follows
  `src/app/DesktopPreReadyPlatform.ts`, and the single-instance lock with `second-instance`
  `src/app/DesktopClerk.ts`.
- The agent apps' marks (`packages/web/src/app/AppMark.tsx`) are T3 Code's drawings in
  `apps/web/src/components/Icons.tsx` and `T3Wordmark.tsx`.

T3 Code is under this licence:

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
