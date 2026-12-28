# User manual

## Simulation and Live

The switch at the top chooses the workspace. They are separate: automations, contacts and numbers of one never appear in the other.

- **Simulation** shows a *SIMULATION MODE* badge. Nothing reaches Instagram. Its numbers come only from your own tests.
- **Live** works with your real account.

To move an automation from Simulation to Live, open it in the flow builder, choose **Export as JSON**, switch to Live and import it. Then choose the account, posts and resource again.

`Ctrl+K` finds every page, automation and action.

## Your first automation

1. **Resources › New resource.** Add a link or upload a file.
2. **Automations › New automation.** Choose *Comment to Follow to Link* and a name.
3. Fill in the guided editor from top to bottom. The preview beside it shows what people see.
   - **What starts it:** posts, keywords, matching and excluded words
   - **Replies to the comment:** the DM, its button, and public replies
   - **Follow check:** on or off, texts and number of checks
   - **What they receive:** message, button, resource
   - **Name and rules:** priority and cooldown
4. **Test** saves it and opens the simulator.
5. **Publish.** Problems are listed with a link to the field.

Changes to a published automation go live only when you publish again. People in the middle of a conversation finish the version they started.

### Keyword matching

| Match | "PROMPT" reacts to |
| --- | --- |
| Whole word | "prompt please", not "prompts" |
| Exact text | only "prompt" |
| Starts with | "prompt please", not "send prompt" |
| Contains | "prompts" too |
| Any text | every comment or message |

Capital letters do not matter. If several automations fit, the one with the lower priority number wins.

### Placeholders

`{{first_name}}`, `{{username}}`, `{{name}}`, `{{keyword}}`, `{{last_reply}}`, `{{account_username}}`

### Schedule

**Automations** › menu of an automation › **Schedule** sets a start, an end or both, in your time zone. Outside this period no new conversation starts. People who are already in one can finish it. The time of the comment counts, not the time it was processed. The automation must also be published.

A schedule cannot send messages to people by itself. Instagram allows messages only after someone comments or writes.

## Simulator

Post comments as different people and use the chat like on Instagram. Useful controls:

- **Follows the account:** the truth that the follower check sees
- **Problem:** let Instagram fail in different ways
- **Time:** move the clock forward for delays and the 24-hour window
- **Deliver the last webhook again**, **Restart the server:** nothing may be sent twice

Two phones show the Reel and the conversation. The strip above them shows how far the person got. **Replay** plays the conversation again without sending anything.

The panel at the side shows the running automation, whether the resource is **Locked** or **Delivered**, and why a comment was ignored.

## Flow builder

For branches, delays, tags and questions. Drag a step from the left or click it. Pull a line from a dot on the right side of a step to the next one.

| Action | Keys |
| --- | --- |
| Undo, redo | Ctrl+Z, Ctrl+Shift+Z |
| Copy, paste, duplicate | Ctrl+C, Ctrl+V, Ctrl+D |
| Delete a step or line | Del |
| Save | Ctrl+S |

The right side has **Step** (settings), **Preview** and **Problems**. The menu has version history, duplicate, and JSON export and import.

**Play the flow** in the toolbar lets a signal run through your draft as a person who follows after being asked, already follows, never follows, or cannot be checked. Nothing is sent. **Replay on the canvas** in the activity log shows the path a real conversation took.

A flow you change here can no longer be opened in the guided editor. AutoBot asks first.

A **Send resource** step with follow check refuses to send unless a *Verify follower* step has just succeeded, however you connect the lines.

## Inbox and contacts

- Reply yourself within 24 hours of the person's last message. After that Instagram does not allow it.
- **Pause automation** stops automations for one person while you talk.
- Tags and notes are private. **Export data** and **Delete** are for privacy requests.

## Resources

Links must start with `https://`. People receive an AutoBot link that counts clicks and leads to yours. An expiry applies to that link, not to the file on Google Drive: a public Drive link can be passed on.

## Dashboard and analytics

**Export CSV** on the analytics page saves the numbers of the chosen period.

Numbers are counted from stored events, in your time zone. Two need care:

- **New followers seen** counts people who did not follow at the first check and did at a later one. It does not prove that your automation was the reason.
- **Clicks** leave out known link-preview bots, but not every one.

## Emergency stop

In the top bar. Stops every automated message of the current workspace. Messages that were already waiting go out after you choose **Resume automation**, if they are still allowed.

## Settings

- **Automation:** limits, opt-out words, storage periods
- **Your account:** time zone, password, devices, two-factor sign-in
- **Appearance:** theme and motion
- **Safety and backup:** emergency stop, connection, encryption, backup
