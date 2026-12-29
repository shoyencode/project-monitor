# project-monitor

Private read-only dashboard to follow the progress of projects and their issues.

- **Staging**: updated at every merge.
- **Production**: updated when the owner approves a version.
- What the project does, and for whom: [docs/PRODUCT.md](docs/PRODUCT.md)
- How the agents work: [CLAUDE.md](CLAUDE.md)

To try it on a computer, with Node 22 or later: `npm ci`, then `npm run dev`.

## Setting up sign-in online

Once for staging (`project-monitor-staging`) and once for production (`project-monitor`):

1. Make a long random code and keep it in a password manager (20 characters or more; under 16 it is refused).
2. In the Cloudflare dashboard: Workers & Pages, the application, Settings, Variables and Secrets, Add.
3. Type **Secret**, name `SETUP_CODE`, value: the code. Then **Deploy**.
4. Open the application on each device, choose "Set up this device" and enter the code.
5. Once every device is registered, delete `SETUP_CODE` in the same place, then **Deploy**: nobody can register any
   more. To add a device later, set a new code the same way.
