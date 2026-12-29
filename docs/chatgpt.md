# Connect your ChatGPT account to DiLMS

In the teacher workspace, open **Connections → Connect ChatGPT**. Select **Copy instructions for ChatGPT** and paste the text into a new chat. If the assistant has access to the relevant tabs, it can help fill out the forms and verify the result. In a regular chat, it can guide you through each step. Sign in, create and enter the secret key, acknowledge warnings and approve permissions yourself. Never share passwords, login codes, keys or screenshots containing them with an assistant.

## Where to start

Teachers can set up their own connections in a deployed V2 studio. They do not need a DiLMS support administrator account or an administrator to add the tunnel. The studio services are set up once during installation.

The [local playground](http://teacher.localhost:5174/#connections) includes an example. Select **Personal** or **Team workspace**, then open **Example and workspace check**. The demo runs only on this computer, without an MCP gateway or HTTPS sign-in from ChatGPT. Do not issue a key for it or expose it to the internet. For a live connection, open the same screen in your deployed studio. To import JSON locally, use **Connections → Suggestions → Import from chat**.

## 1. Choose your ChatGPT workspace

Sign in to DiLMS as a teacher. Open [ChatGPT Plugins](https://chatgpt.com/plugins) in the same browser. The workspace choice in the DiLMS wizard changes the instructions you see. Use the profile menu in ChatGPT to switch workspaces.

- For an individual account, choose the personal workspace. You do not need to create a team.
- For a team, note the name of the target workspace. Check that it supports [custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) and that you have permission to connect your studio there.

If DiLMS is already installed, compare its Server URL or Tunnel ID with this studio’s details. Connect the existing plugin only if they match. Leave any other studio’s connection intact. A matching name, role and permission list alone cannot identify a studio. Otherwise, look for **+ → Add custom MCP server**. If the option is missing, check which account and workspace you are using and which permissions OpenAI grants you. You do not need a key for this check.

## 2. Connect your studio

| Available route | What to select under Connection |
| --- | --- |
| ChatGPT can reach the studio over HTTPS | Under **Direct HTTPS connection**, select **Copy URL**. Paste it into **Server URL**. Skip to step 3. No key or tunnel is required. |
| A suitable tunnel is already **Online** | Copy the ID from DiLMS. Select **Tunnel** and that ID. Reuse the existing key. |
| You need a new tunnel | Follow the instructions below. |

### Create a personal tunnel

1. Check that **Add tunnel** is available in DiLMS. If no slots are free, use an existing tunnel or a direct connection. Wait until you know you can use the key before creating it.
2. In [OpenAI Platform tunnel settings](https://platform.openai.com/settings/organization/tunnels), select the personal organization for the same account or a team organization where you have **Tunnels Read and Manage** permissions. Create and name a tunnel.
3. Open its settings. Check that the right Platform organization appears in the list of associations. Also add the **ChatGPT workspace** you chose in step 1. Save and check that the workspace appears in the list. [One tunnel can serve several workspaces](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). Associating a Platform organization alone does not guarantee that ChatGPT will list the tunnel.
4. Copy the **Tunnel ID**. In DiLMS, select **Add tunnel** and paste the ID. Selecting a tunnel in ChatGPT requires **Tunnels Read and Use**.
5. In the same organization, create a [dedicated restricted project key](https://platform.openai.com/settings/organization/api-keys). Choose **Restricted** and grant only **Tunnels Read and Use**. Paste the key into **OpenAI project key** in DiLMS and select **Add**. The studio stores the key encrypted and starts the client on the server. Teachers do not need to install software on their computers.
6. Wait for **Online**. In ChatGPT, choose **Connection → Tunnel** and find the tunnel or enter its ID. If it does not appear, check the account, workspace association and permissions. Knowing the ID alone does not grant access.

## 3. Authorize and verify the connection

1. Name the plugin **DiLMS** in ChatGPT, select the connection method and choose OAuth. Keep **CIMD** for automatic setup. If **Default scopes** and **Base scopes** are visible, enter only `drafts`. Read the warning. If you agree, select **Create as a plugin**, install the plugin and connect it.
2. On the DiLMS consent screen, check your username, teacher role, resource and requested permissions. If the client requests additional permissions, select **Drafts only** for the first test. This also excludes background refresh. A standard OAuth token lasts 15 minutes. To allow refresh for 30 days, request and approve `offline_access` explicitly alongside the permissions you need.
3. Open a new chat, select the plugin with `@` and send this test prompt.

> Call only get_workspace with no arguments. Show only role and permissions.

Expect `teacher` and `["drafts"]`. This call neither reads student data nor creates materials. If it returns `admin`, revoke the grant in that account, sign in as a teacher and reconnect. **Online** confirms that the transport works. **My connections** shows granted permissions, token expiry and, when allowed, the separate refresh expiry. The teacher page refreshes these details every 15 seconds while open. A successful call from the chosen chat verifies the whole path. Only the teacher can assign work after reviewing it.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| ChatGPT cannot find the ID | Check the organization, workspace association and Use permission. A Platform organization alone may be insufficient. |
| Status unknown or offline | Refresh after a minute. Check the ID, key expiry and permissions. If a shared tunnel is unavailable, try a personal tunnel or direct HTTPS. |
| Consent screen does not open | Sign in to DiLMS in the same browser first. If client verification is unavailable, try again later. The administrator should check outbound access to ChatGPT metadata. |
| Access needs to end | Revoke the specific grant under **My connections**. Disabling a personal tunnel pauses access. Deleting it in DiLMS revokes all grants for that tunnel and removes the stored key. Direct connections remain active. Revoke the key and remove the tunnel separately in Platform. |
| Key expires soon | Create a new restricted key, select **Replace key**, wait for a fresh **Online** status and revoke the old key in Platform. |

## For installation administrators

- Apply the V2 migrations. Existing V2 tunnel records remain shared. Users migrating from V1 must reconnect. Support administrators manage shared tunnels. Only the owner can manage a personal tunnel. Each studio supports up to four tunnels, including disabled ones.
- The [V2 installation](../deploy/README.md) needs running `web`, `backend`, `mcp` and `tunnels` services and a valid `V2_MCP_ORIGIN` HTTPS origin without a path or trailing slash. Django and the worker must use matching `V2_MCP_INTERNAL_TOKEN` and `V2_TUNNEL_ENCRYPTION_KEY` values from [installation settings](../README.md#installation-settings). Keep `/internal/` private. The local playground does not start the worker.
- The worker needs access to MCP at the studio address and outbound HTTPS to OpenAI. For [automatic OAuth](https://developers.openai.com/plugins/build/auth), the DiLMS server fetches only the [fixed ChatGPT client document](https://chatgpt.com/oauth/client.json) over HTTPS. Keep the exact default `https://chatgpt.com/connector_platform_oauth_redirect` in `V2_MCP_REDIRECT_URIS`. Arbitrary client URLs and wildcards are unsupported. `V2_MCP_CLIENT_ID` remains available for a preregistered public client.
- Keep request bodies, URL parameters and tokens out of logs. Diagnose [Platform authorization, worker connectivity and tool calls](https://github.com/openai/tunnel-client/blob/master/docs/troubleshooting.md) separately. Record the timestamp and a redacted error message.
