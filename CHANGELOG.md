# Changelog

Follows [Keep a Changelog](https://keepachangelog.com) and [Semantic Versioning](https://semver.org).

## [1.1.0-beta.1] - 2026-12-28

New interface, new name. Existing data and settings are kept. After updating, run `setup.ps1` or `setup.sh` once to build the new interface.

### Added

- Public page with an interactive 3D scene, a short intro that can be skipped, and a demo that runs only in the browser
- `Ctrl+K` search for pages, automations and actions
- Flow builder: play a flow as four kinds of people, or replay a real conversation from the activity log
- Simulator: two phones side by side, progress of the conversation, replay
- Analytics: funnel and CSV export
- Automations as a list or as cards, collapsible sidebar, appearance settings for theme and motion
- Automatic accessibility check of every main screen in both themes

### Changed

- All screens use one design system in a dark and a light theme
- VictorFlow is now called AutoBot. In new installations the simulated account is `autobot_demo`
- Signed-out visitors see the public page at `/`. The sign-in is at `/login`
- Scripts and styles are sent compressed and cached by the browser

### Fixed

- Jumping to a section of the guided editor could push the top bar out of view

### Not verified

- Real Instagram accounts and hosted deployments

## [1.0.0-beta.1] - 2026-12-28

First public version. Working title in the interface: VictorFlow.

### Added

- Automation engine for comments, DM keywords and story replies
- Follower verification before a resource is released
- Guided editor with 10 templates, visual flow builder, schedules and version history
- Simulator that runs the real engine against a pretend Instagram
- Inbox, contacts, resources, analytics, activity logs and system health
- PostgreSQL job queue with outbox, retries, dead letters and crash recovery
- Owner sign-in with two-factor, encrypted storage and audit log
- Windows setup, Docker configuration, Render Blueprint, backup and restore

### Not verified

- Real Instagram accounts and hosted deployments
