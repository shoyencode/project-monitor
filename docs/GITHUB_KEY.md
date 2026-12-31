# Creating the read-only GitHub key

The key is a GitHub *fine-grained personal access token*. It can read issues, pull requests and commit statuses, and nothing else.
Staging and production each need the secret: make one key for each, so that you can remove one without the other.

## 1. Create the key on GitHub

1. Click your picture (top right), then **Settings**.
2. In the left sidebar, click **Developer settings**, then **Personal access tokens** → **Fine-grained tokens**.
3. Click **Generate new token**.
4. **Token name**: `Project Monitor` for production, `Project Monitor staging` for staging.
5. **Expiration**: choose a date, for example in 90 days or in a year, and note it. Once it has passed, the
   application says that GitHub refused the key.
6. **Resource owner**: your own account.
7. **Repository access**: **Only select repositories**, then pick your project repositories and
   `projects-management`. Add each new project here later.
8. **Permissions** → repository permissions: add **Issues**, **Pull requests** and
   **Commit statuses**, each with **Read-only**. GitHub adds **Metadata: Read-only** by itself. Add nothing else, and no account permission.

   The pages of the projects list pull requests. GitHub's documentation does not say whether the list of issues of a
   private repository includes them without the second permission, so the application asks for it. Without it, a
   project page says that pull requests may be missing.

   Commit statuses say which pull requests wait for your approval. Without that permission, the dashboard says that
   some repositories could not be read.
9. Click **Generate token** and copy it. GitHub shows it only once.

The application shows only your followed projects (repositories with the topic `agent-team` that are not archived)
and your tool, `projects-management`: select it too. Any such key can also read your *public* repositories, even when you
did not pick them.

## 2. Put it in Cloudflare

Type it in Cloudflare only: never in a message, an issue or a file.

1. In the Cloudflare dashboard, open **Workers & Pages**.
2. Select the application (`project-monitor-staging` for staging, `project-monitor` for production), then
   **Settings**.
3. Under **Variables and Secrets**, select **Add**.
4. Type **Secret**, variable name `GITHUB_TOKEN`, and paste the key as the value.
5. Select **Deploy**.

## Replacing or removing it

Create a new key and replace the value in Cloudflare. To cut the access at once, delete the key on GitHub, under
**Fine-grained tokens**.
