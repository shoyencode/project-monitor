# project-monitor

Private read-only dashboard to follow the progress of projects and their issues.

- **Staging**: updated at every merge.
- **Production**: updated when the owner approves a version.
- What the project does, and for whom: [docs/PRODUCT.md](docs/PRODUCT.md)
- How the agents work: [CLAUDE.md](CLAUDE.md)

To try it on a computer, with Node 22 or later: `npm ci`, then `npm run dev`.

## Guides for the owner

No code to write. There are two applications in Cloudflare: `project-monitor-staging` (staging) and `project-monitor`
(production). Each has its own database, secrets and passkeys.

- [First production version](#first-production-version)
- [Set up a device](#set-up-a-device)
- [If a device is lost](#if-a-device-is-lost)
- [Go back to an earlier version](#go-back-to-an-earlier-version)
- [Read the computing time](#read-the-computing-time)
- [Create the GitHub key](docs/GITHUB_KEY.md)

## First production version

Before you approve it, [read the computing time](#read-the-computing-time) on staging and send the figures to the agents.

Then approve the version. A few minutes later, the comment "Version … in production" appears on its pull request. The
application `project-monitor` does not exist in Cloudflare before that, and it shows nothing private until you have done
the steps below.

1. **Secret 1, the setup code.** Make a new random code of at least 20 characters, not the staging one, and keep it in
   your password manager. In Cloudflare: **Workers & Pages**, `project-monitor`, **Settings**, **Variables and
   Secrets**, **Add**. Type **Secret**, name `SETUP_CODE`, value: the code. Then **Deploy**.
2. **Secret 2, the GitHub key.** [Create a second key](docs/GITHUB_KEY.md) for production and add it the same way, under
   the name `GITHUB_TOKEN`.
3. **Register both devices.** On the PC, then on the phone, open `https://project-monitor.shoyencode.workers.dev`,
   choose **Set up this device**, type the setup code and choose **Create a passkey**. You must do this even though they
   work on staging: a passkey only works at the address where it was created.
4. **Install the application** from that address, and remove the staging one from your phone.
5. **Open the dashboard before History**, and leave it open while it says that it is checking what waits for your
   approval.
6. **Delete `SETUP_CODE`**, so that nobody else can register:
   1. On each device, sign out, then sign in again. Both must work before you go on.
   2. In Cloudflare: **Workers & Pages**, `project-monitor`, **Settings**. Under **Variables and Secrets**, click the
      delete icon next to `SETUP_CODE`. If there is no icon: **Edit**, then the **X** next to it.
   3. Select **Deploy**. Leave `GITHUB_TOKEN` as it is.
   4. To check: open the application in a private window, choose **Set up this device** and type anything. It must answer
      "Setting up a device is closed".

   Do the same for `project-monitor-staging` if its `SETUP_CODE` is still there. Your devices stay signed in.

## Set up a device

1. In Cloudflare, add a secret `SETUP_CODE` to the application, as in step 1 above (under 16 characters is refused).
2. On the device, open the application, choose **Set up this device**, type the code and create the passkey.
3. Delete `SETUP_CODE`, as in step 6 above.

## If a device is lost

The database does not say which passkey belongs to which device. So you remove all of them, then set up again the
devices that you still have. Your projects are not affected, and the GitHub key does not need replacing: it was never on
the device. For staging, use `project-monitor-staging` and `project-monitor-staging-db` instead.

1. In **Workers & Pages**, `project-monitor`, **Settings**: if `SETUP_CODE` is there, delete it and select **Deploy**.
2. In Cloudflare, open the **D1 SQL database** page, select `project-monitor-db`, then **Console**.
3. Paste this line and select **Execute**. No device can sign in any more:

   ```sql
   DELETE FROM passkeys;
   ```

4. Then this one. Every device is signed out at once, the lost one included:

   ```sql
   DELETE FROM sessions;
   ```

5. [Set up](#set-up-a-device) each device that you still have, with a **new** code.

## Go back to an earlier version

Use this when a new version of production is broken. The first version has no earlier one: ask the agents for a fix.

1. On GitHub, open the pull request of the newest version and note the date and time at which it was merged. Do not use
   the date on the **Releases** page: the release is written after the new version is already online.
2. In Cloudflare: **Workers & Pages**, `project-monitor`, **Deployments**. Find the version that was in use just before
   that time, open its menu with three dots and select **Rollback**. A change of secret also appears as a version, so
   go by the time, not by the position in the list.
3. **If Cloudflare says that secrets have changed, cancel.** Going on would bring back the old values: an old setup code
   that lets someone register, or a GitHub key that you removed. Ask the agents to release a fixed version instead.
4. Open the application and check that you can sign in. Then, under **Variables and Secrets**, check that there is no
   `SETUP_CODE`.
5. Tell the agents what was broken. The repository still holds the broken change: the next version you approve would put
   it online again unless it is fixed or undone first.

**The database does not go back.** A new version may have changed its structure (the files of `migrations/`), and that
change stays. The older code usually works with it, but not always: if sign-in or a page now fails, return to the newest
version with **Rollback** on it, and ask for a fix. Do not restore the database yourself: it needs a command line,
erases what was written since, and is only possible for 7 days. Ask the agents.

While an older version is online, leave the secrets as they are until the fixed version is released: Cloudflare may
refuse the change. If a device is lost in the meantime, steps 2 to 4 of [If a device is lost](#if-a-device-is-lost) still
cut its access.

## Read the computing time

The free plan of Cloudflare gives each request 10 ms of computing.

1. On staging, open the dashboard, History and the page of `projects-management`, about 5 times each, over a few minutes.
2. In Cloudflare: **Workers & Pages**, `project-monitor-staging`, **Metrics**, last 24 hours.
3. Note **CPU time P99** under **Key metrics**, then P50 and P90 in the **CPU time** panel under **Latency**.
4. Under **Errors by outcome**, look for **Exceeded CPU limit**.
5. Send these four figures, or a screenshot, to the agents.

| What you read | What it means |
|---|---|
| "Exceeded CPU limit" above 0 | Pages have already failed. To fix before production |
| P99 above 10 ms, without that error | Over the free limit, tolerated for now. To fix before production |
| P99 under 10 ms | Fine today |

**Observability**, in the same application, lists each request with its address and its computing time.
