# How VictorFlow uses the Instagram API

Checked against Meta's documentation in December 2026, Graph API v27.0. VictorFlow has **not** been run against a live account yet, see the [test report](TEST_REPORT.md).

## Calls

Host `graph.instagram.com`, version from `META_GRAPH_VERSION`.

| Purpose | Call | Permission |
| --- | --- | --- |
| Sign in | `instagram.com/oauth/authorize`, `api.instagram.com/oauth/access_token` | |
| 60-day token, refresh | `/access_token`, `/refresh_access_token` | |
| Profile and posts | `/me`, `/{ig-id}/media` | `instagram_business_basic` |
| Public reply | `POST /{comment-id}/replies` | `instagram_business_manage_comments` |
| Comment polling | `GET /{media-id}/comments` | `instagram_business_manage_comments` |
| Private reply | `POST /{ig-id}/messages` with `recipient.comment_id` | `instagram_business_manage_messages` |
| DM | `POST /{ig-id}/messages` with `recipient.id` | `instagram_business_manage_messages` |
| Follower check | `GET /{person-id}?fields=is_user_follow_business` | `instagram_business_manage_messages` |
| Views and reach | `GET /{media-id}/insights` | `instagram_business_manage_insights` |
| Webhooks | `POST /{ig-id}/subscribed_apps` | |

## The follower check

Instagram answers only after the person has sent a message or tapped a button. A comment alone is not enough, which is why the flow starts with a button.

| Instagram's answer | Status | What happens |
| --- | --- | --- |
| `true` | Following | The resource is sent |
| `false` | Not following | Follow request with a check button |
| Error, timeout, missing field | Unknown | "Please try again". The resource stays locked and nobody is told that they do not follow |

The check runs again directly before the resource is sent. The send step itself refuses to run without a fresh confirmation, whatever the flow looks like.

## Finding comments

1. **Webhooks** arrive at once, but Meta delivers comment webhooks only with Advanced Access.
2. **Polling** asks the comments endpoint, by default every 60 seconds, for posts used by a published automation. It reads the 50 newest top-level comments, so a post with a sudden rush may lose some. It stops when webhooks arrive.

Change this in **Settings › Finding comments**.

## Buttons in the first DM

Meta's private reply page shows only text. In *Automatic* mode VictorFlow tries a button first. If Instagram refuses it, it sends text such as *Reply "GET" to receive it* and remembers that for the account.

## Limits

| Limit | Value |
| --- | --- |
| Text message | 1000 bytes |
| Text with buttons | 640 characters, 1 to 3 buttons |
| Button label | 20 characters. Meta gives no number, this is VictorFlow's safe limit |
| Quick replies | 13, 20 characters each |
| Private replies | One per comment, within 7 days, 750 per hour. VictorFlow stops at 600 by default |
| Normal messages | Within 24 hours of the person's last message |

The 7-day human agent window is not used. The inbox closes the reply box after 24 hours.

## When a send is unclear

If the connection breaks after a message left, VictorFlow cannot know whether Instagram delivered it. It does not send again. The message is marked *unclear* until Instagram's echo confirms it, or you decide in **System Health**.

## Changing the version

Set `META_GRAPH_VERSION` and restart. Read the [changelog](https://developers.facebook.com/docs/graph-api/changelog) first.
