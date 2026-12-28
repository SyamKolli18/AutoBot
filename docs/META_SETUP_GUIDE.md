# Connect a real Instagram account

This guide is for beginners. Plan about an hour, plus waiting time if Meta wants to verify your business. Everything here uses Meta's official pages.

Meta renames menus often. The names below were read from Meta's documentation on 26 December 2026. If a name differs, look for the closest one.

## Before you start

- [ ] VictorFlow is online at an `https://` address. Meta cannot reach `localhost`. See [Render](RENDER_DEPLOYMENT.md).
- [ ] Your Instagram account is a **Creator** or **Business** account. In the Instagram app: Settings › Account type and tools › Switch to professional account.
- [ ] You have a Facebook account to register as a developer.

### What needs approval, and what does not

| | Standard Access | Advanced Access |
| --- | --- | --- |
| For | Accounts you own or manage, added to your app | Accounts of other people or businesses |
| App Review | Not required | Required |
| Comment webhooks | Not delivered. VictorFlow checks for comments every 60 seconds instead | Delivered at once |

**Publishing the app.** Messages and button taps reach VictorFlow only through webhooks, and Meta says an app must be Live to receive them. [Meta's app creation page](https://developers.facebook.com/docs/instagram-platform/create-an-instagram-app) also says that your app must be connected to a business that has completed Business Verification before you can publish it. So expect to need Business Verification, even for your own account. Check what your own dashboard asks for. Nobody can promise that Meta approves an app or a business.

## 1. Register as a developer

1. Open https://developers.facebook.com and choose **Get Started**.
2. Accept the terms, confirm your phone number and email, and choose an occupation.

## 2. Create the app

1. In the App Dashboard choose **Create App**.
2. Enter an app name and email. Do not use "Instagram" or "Meta" in the name.
3. Choose the use case **Other**, then the type **Business**.
4. In the new app, find **Instagram** and choose **Set up**. This adds **API setup with Instagram login**.

VictorFlow uses **Instagram Login**. Do not choose the variant with Facebook Login. No Facebook Page is needed.

## 3. Copy the app ID and secret

Open **Instagram › API setup with Instagram login**. Use the **Instagram app ID** and **Instagram app secret** from this page. They can differ from the app ID on the general settings page, and mixing them up is the most common mistake.

Add them to your server settings (Render: **Environment**), then let it restart:

```
META_APP_ID=...
META_APP_SECRET=...
META_WEBHOOK_VERIFY_TOKEN=...   (already generated)
```

Never put the secret in a chat, a screenshot or GitHub.

## 4. Copy the addresses from VictorFlow

In VictorFlow switch to **Live** and open **Instagram Accounts › Addresses for the Meta App Dashboard**. Each has a copy button.

| VictorFlow | Where it goes in Meta |
| --- | --- |
| Webhook callback URL, `/api/webhooks/instagram` | **Configure webhooks › Callback URL** |
| OAuth redirect URL, `/api/oauth/instagram/callback` | **Set up Instagram business login › Redirect URL** |
| Deauthorize callback URL, `/api/meta/deauthorize` | **Business login settings** |
| Data deletion URL, `/api/meta/data-deletion` | **Business login settings** |
| Privacy policy URL, `/privacy` | **App settings › Basic** |

The redirect URL must match exactly, including `https://` and without a slash at the end.

## 5. Set up webhooks

1. In **API setup with Instagram login**, find the webhook section and choose **Configure**.
2. Paste the callback URL, and the value of `META_WEBHOOK_VERIFY_TOKEN` as the verify token. Choose **Save**.
3. Make sure these fields are on: `comments`, `messages`, `message_echoes`, `messaging_postbacks`, `messaging_seen`.

If saving fails, open `https://your-address/healthz` once to wake a sleeping free server, then try again.

## 6. Connect your account

**With the login button.** In VictorFlow choose **Instagram Accounts › Connect Instagram**, sign in at instagram.com and allow every permission.

**With a token.** Useful while the app is not published. In Meta's **API setup with Instagram login**, add your account and choose **Generate token**. In VictorFlow choose **Use a token** and paste it.

VictorFlow never asks for your Instagram password. If Meta says you are not a tester, add the account under **App roles › Roles** and accept the invitation in Instagram's website settings under *Apps and websites*.

### Permissions

| Permission | Used for |
| --- | --- |
| `instagram_business_basic` | Profile, Reels and posts |
| `instagram_business_manage_messages` | DMs and the follower check |
| `instagram_business_manage_comments` | Reading comments and replying to them |
| `instagram_business_manage_insights` | Optional. Views and reach |

## 7. Publish the app

1. Under **App settings › Basic** fill in the icon (1024×1024), privacy policy URL, category and contact email.
2. Connect a business portfolio and complete Business Verification if the dashboard asks for it.
3. Switch the app from Development to **Live**.

## 8. Read the checklist

**Instagram Accounts** shows a checklist for your account. Red means a problem, with the reason. "Access level" stays Unknown because Meta's API does not report it.

## 9. Test with real people

Use a second Instagram account that belongs to you or a friend.

1. **Webhook.** Send your business account a DM. *Last received webhook* changes within seconds, and the message appears in **Inbox**.
2. **Comment.** Publish an automation for one Reel with an unusual keyword, such as `TESTFLOW`. Comment it from the second account. Without Advanced Access, allow a minute.
3. **Not following.** Make sure the second account does not follow you. Tap the button in the DM. You should get the follow request, and no link.
4. **Following.** Follow, then tap **I HAVE FOLLOWED**. The link arrives once.
5. Open **Activity Logs** to see each step.

Your own comments never start an automation.

## App Review, only for other people's accounts

You need it to connect accounts you do not own, and for comment webhooks. In **API setup with Instagram login** open **Complete app review**. Meta asks for:

- at least one successful API call for each permission
- a description of how you use each permission
- a screen recording of the whole flow, with an English interface and captions
- instructions so a reviewer can test it
- Business Verification

## Renewing access

Tokens last 60 days. VictorFlow refreshes them when fewer than 30 days are left, as long as the server runs. If a token expires, choose **Connect Instagram** again. Your automations stay.

If you suspect the app secret leaked, reset it in the Meta dashboard and update `META_APP_SECRET`. For a leaked account token, remove the app in Instagram's *Apps and websites* and connect again.

## Rules to know about

- The follow request is a reciprocity offer. Meta's [developer policies](https://developers.facebook.com/devpolicy) forbid programs that exchange followers, and say nothing direct about asking for a follow before a link. VictorFlow asks you to confirm this once before the first live follow-gated automation. The decision and the risk are yours.
- People must be able to opt out. **STOP** always works.
- You can only message someone within 24 hours of their last message. A private reply to a comment is allowed once, within 7 days.

## Common errors

| Message | Fix |
| --- | --- |
| Invalid redirect URI | Copy the OAuth redirect URL again. Check `PUBLIC_BASE_URL` |
| Invalid platform app | You used the Meta app ID. Use the **Instagram** app ID |
| Callback URL couldn't be validated | Server asleep, wrong verify token, or no `https://` |
| Insufficient developer role | Add the account under App roles and accept the invitation |
| The sign-in link expired or was already used | Start again from **Connect Instagram** within 10 minutes |
| Connected, but nothing arrives | App not Live, or webhook fields off. Choose **Subscribe webhooks** in VictorFlow |

More in [Troubleshooting](TROUBLESHOOTING.md).

## Official pages

- [Create an Instagram app](https://developers.facebook.com/docs/instagram-platform/create-an-instagram-app)
- [Get started with Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/get-started)
- [Business login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login)
- [Webhooks](https://developers.facebook.com/docs/instagram-platform/webhooks)
- [Private replies](https://developers.facebook.com/docs/instagram-platform/private-replies)
- [App Review](https://developers.facebook.com/docs/instagram-platform/app-review)
