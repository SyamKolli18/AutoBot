# Development log

## 28 December 2026: new interface

The whole frontend was redesigned. The engine, the database and the API did not change. The server got one addition: compressed, cached delivery of the built files.

Problems found by testing, and fixed before publishing:

- Pages were created anew on every navigation, so a change in the address alone, such as opening a conversation, never showed up
- The search ran the wrong command when a fuzzy match came first
- Hidden form elements made the whole window scroll, not only the page
- With reduced motion, parts of the public page stayed invisible until scrolled to
- On a computer without a graphics card the 3D scene ran on the processor and froze the sign-in for seconds. GitHub Actions found this one. Such computers now get a still picture
- Scripts were sent uncompressed: 1,976 KB became 594 KB on the public page

Measurements are in the [test report](docs/TEST_REPORT.md#performance).

## 28 December 2026: first publication

The project was written before it had a Git repository. It was published in one import, split into commits by area. All commits carry the date of the import, not of the original work.

Checked before publishing: all backend, component and browser tests, and a Gitleaks scan of the files and of the Git history. One browser test had an ambiguous selector and failed once. The selector was fixed, the application was not changed.
