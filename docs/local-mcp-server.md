# Desktop MCP servers

Chatbox Venice can serve trusted local MCP clients using Streamable HTTP. **Settings → MCP → App-wide MCP servers** creates independent endpoints, with separate loopback ports, random access tokens and permissions. The existing **Share this chat through MCP** remains a separate, narrower endpoint. Endpoint permission profiles can be edited and manually restarted. Enable **Start automatically with Chatbox** on selected profiles to reuse their port at launch. Startup, lock and token persistence are independently configurable and off by default. Up to eight listeners can run together.

An existing single-chat endpoint exposes the selected workspace, saved generations, explicitly supplied text-model requests and optionally its agents. It does **not** provide a conversation send/read tool. The app-wide endpoint adds an explicit conversation grant for that purpose.

The optional workspace shell belongs to the owner’s local Work Mode chat. A linked project uses native Windows PowerShell with AppContainer or Bash with bubblewrap on Linux. The session’s command approval mode controls confirmation within that boundary. The owner can add and revoke other folders from the linked-workspace settings. A folder change invalidates pending command approvals. Workspace shells have no MCP entry point.

## Access tokens

When configuring a stopped endpoint, edit the bearer token or select **Regenerate token**. Enable **Keep the same token across restarts** to reuse the port and save the token with device encryption. Editing the field enables persistence, which you can turn off before starting. A manual stop turns off automatic startup and preserves your token choice. Profiles saved with automatic startup in earlier releases retain their existing credential.

An empty token allows any process on the computer to use the endpoint’s granted permissions. The listener binds to `127.0.0.1` and rejects browser-origin requests and unexpected Host headers. The exported client configuration omits the Authorization header in this mode.

Endpoints stay connected while you move between chats, Studio and settings. Project and collection protection is checked when their data is accessed. The endpoint’s lock setting controls admission during an application-wide lock.

## Access profiles

| Profile | Data and operations |
| --- | --- |
| Models and Studio only | Acts as a local router. Configured LLMs, optional external function schemas, direct Venice Studio pipelines, optional direct Venice web search and input/output transfer in an internal temporary workspace. |
| Shadow workspaces only | Can create and manage only this endpoint’s temporary workspaces, with the individually granted tools and agents. Cannot retain a temporary workspace as a normal chat or access existing chats. |
| Authorized app access | Can discover unlocked root chats and use granted features. Creating, configuring/deleting chats and reading/sending conversation messages have separate controls. Cannot read another endpoint’s temporary workspace or bypass protected content. |

All profiles separately control file reading, uploads/writes, LLM calls, automatic LLM approval, Studio, and automatic Studio approval. Full/shadow profiles can additionally grant isolated code execution, search, forwarded MCP services and multi-agent operation. Dedicated agents must be selected for the endpoint; their own guardian policies and nested permissions still apply. A sandbox ID never authorizes raw access to a worker: use reviewed agent tools.

**Auto** preserves app/model privacy choices, including strongest supported automatic Venice transport. **Require E2EE** filters text calls to E2EE Venice models and fails if encryption or verification fails. **Require TEE or E2EE** permits attested Venice models, using E2EE for capable models. These requirements never fall back to ordinary models. Studio images/audio/video use separate Venice APIs and are not made E2EE by this switch.

An external MCP client receives decrypted results on this computer. The model connection can still be E2EE: Chatbox encrypts before sending to Venice and verifies/decrypts the response locally. Optional external function schemas are definitions only: app_model returns proposed calls without executing them. The external orchestrator executes its tools and supplies explicit tool results in its next request. With encrypted-text E2EE transport these definitions, arguments and results use the existing encrypted tool protocol; native non-E2EE providers have their normal visibility.

## Client setup

The MCP initialization response points clients to `chatbox_help`. Call it with `{}` to list the endpoint's current tools in English, or pass `{"tool":"venice_voice_library"}` for the live schema and usage. For Studio, the guide covers model parameters, stable request IDs, job status and binary download. For ElevenLabs, it covers language filters, the first-language option, pagination, preview and where to pass the voice ID.

Copy a running endpoint’s configuration into a Streamable HTTP MCP client that supports an Authorization header:

```json
{"mcpServers":{"chatbox-router":{"url":"http://127.0.0.1:YOUR_PORT/mcp","headers":{"Authorization":"Bearer YOUR_LOCAL_TOKEN"}}}}
```

This is an MCP endpoint, not an OpenAI-compatible HTTP API server. Each port accepts only its own token. Stopping an endpoint disables its automatic startup. **Stop all MCP endpoints** stops listeners and disables their startup profiles. App lock cancels pending operations and closes listeners by default. With **Keep endpoint active while the app is locked**, selected listeners stay connected. In **Models and Studio only**, the connected endpoint can read text and Studio catalogs, describe individual Studio models and run preapproved text calls. Turn on **Allow granted operations while locked** to let that app-wide endpoint use its configured tools and unprotected storage behind the lock screen. This can keep Studio generation, transfers, web search and permitted operations on unprotected chats or collections available. The endpoint’s ordinary authorization still applies. Data protected by PIN, biometrics or a collection passphrase and requests that need an owner response require unlocking. A Models and Studio only endpoint with background operations and automatic Studio approval enabled can start and finish Studio jobs through the lock transition, including audio. If Start automatically is enabled, this router can start on its saved port before the app is unlocked. Other startup profiles resume after app unlock. Window destruction or quitting closes all listeners. Each run receives a fresh internal grant.

## Application tools

- **app_contexts**: list/get authorized root workspaces; create, configure or permanently delete them when granted. Creation uses request_id. New workspaces inherit no conversation, global system prompt, knowledge collection or OS directory. Use settings for the chosen provider/model, context/token parameters and permitted multi-agent policy. System-prompt changes additionally require conversation permission.
- **app_context_tools**: discover actual tool schemas for a context. **app_call** executes one of these tools after argument and capability validation. This includes the reviewed agent lifecycle/file-transfer tools.
- **app_conversation**: explicit read or send. Sending uses saved conversation context and only endpoint-granted tools, with ordinary configured model transport. It refuses busy chats and incomplete bounded history rather than silently dropping earlier instructions. Compact long conversations in the app first. This API is a bounded MCP conversation runner; it does not emulate every UI command.
- **app_models / app_model**: router text-model discovery and one model turn, without implicit chat history. Returns contentParts (including proposed tool calls), text, usage and available local verification evidence. Provide tools only when external function schemas were granted. Definitions use {name, description, inputSchema}; assistant toolCalls use {toolCallId, toolName, input}; tool messages use {role: "tool", toolCallId, toolName, result}.
- **venice_studio**: direct catalog/pricing, generation, quotes, status, bounded wait, pause/resume, remote queue cleanup, transcription, voice conversion and supported voice cloning. For images, wait with `kind: "image"` and the generation ID before downloading. `timedOut: true` means the generation is still running. `status: "error"` carries the stored error message and, when available, the provider error code and failed output ID. Image generation accepts referencePaths; video references map API reference parameter names to uploaded workspace paths. For Topaz, use `kind: "video"` and `references.video_url`. The model description lists enhancement controls including `options.upscale_factor` where available. For speech and voice conversion, use `options.voice` for a compatible voice ID. `clone_voice` accepts an uploaded sample at `filePath` and returns a handle to use with the same model. `voices` lists local, unexpired handles created by this endpoint. Reusable handles are deliberately kept past workspace cleanup, while temporary uploads and generated files follow the regular cleanup policy.
- **venice_voice_library**: use `{action:"search",model:"elevenlabs-tts-v4",filters:{query:"narrator",language:"it",page:1}}` with a compatible model. Search uses the public APIMODELS catalog. `preview` takes the returned `id` as `voiceId` and the returned `previewUrl` to deliver playable MP3 audio. The public catalog and previews do not receive the Venice key. Availability for synthesis is decided by Venice.
- **venice_raw**: separately opt into direct calls on the endpoint. Use a method, v1-relative path, optional query, and JSON or multipart body. For example, `{method:"GET",path:"/models",query:{type:"video"}}`. Read the [Venice OpenAPI specification](https://docs.venice.ai/swagger.yaml) for endpoint-specific arguments. Responses carry the upstream status, MIME type and JSON, text or base64 data. Writes need a stable `request_id`; Studio automatic approval covers these writes when enabled. The request uses the official Venice origin with HTTPS and does not forward the key to any other host. It is bounded by the MCP request size and a 6 MiB response limit. The tool performs no client-side E2EE, streaming or account-credential operations. For large media, use Studio's upload, wait and download tools. Raw responses are not retained for replay.
- **venice_raw_transport**: discover the direct HTTP base URL for `curl` and other local clients. The same endpoint grant and client token apply. Transfers bypass JSON-RPC and use standard HTTP bodies, status codes and streaming. Use this for large raw requests and binary downloads.

### Direct HTTP for large Venice requests

Use the URL shown under the opted-in desktop endpoint or returned by `venice_raw_transport`. Replace the port and set `CHATBOX_MCP_TOKEN` to the endpoint’s local token. A tokenless endpoint accepts local non-browser clients without a Bearer header.

```sh
base='http://127.0.0.1:3000/venice/api/v1'
curl -fsS -H "Authorization: Bearer $CHATBOX_MCP_TOKEN" "$base/models?type=video"
curl -fsS -H "Authorization: Bearer $CHATBOX_MCP_TOKEN" \
  -H 'Content-Type: application/json' --data-binary @queue.json "$base/video/queue"
curl -fsS -H "Authorization: Bearer $CHATBOX_MCP_TOKEN" \
  -H 'Content-Type: application/json' --data-binary @retrieve.json "$base/video/retrieve" -o response.bin
```

Upload files with `--data-binary @file` or `-F file=@file` so curl supplies a Content-Length. The proxy accepts bodies and responses up to **50 MiB**, with a **68 MiB** request limit for video JSON to fit the base64 encoding of a 50 MiB clip. Venice still enforces its per-endpoint, format, model and total request-size limits. Check the response MIME type before naming a downloaded file: a pending queue can return JSON from the retrieval route.

The proxy streams without creating a local file or resubmitting a paid request. Requests are sent only to the official Venice HTTPS origin using the configured Venice key. Server redirects are passed to the client for HTTPS locations. Credential management and client-side E2EE stay outside this proxy. Writes require review of the path and transfer metadata unless Studio automatic approval is enabled. A raw queued result remains subject to Venice’s own cleanup workflow, for example `POST /video/complete`. [Venice Video Queue](https://docs.venice.ai/api-reference/endpoint/video/queue)
- **venice_web_search_brave**, **venice_web_search_google**, **venice_web_search_exa**: opt in with **Expose Venice web search engines separately** on an app-wide endpoint. The tools use Venice’s `/augment/search` with the selected search engine and return structured URLs, titles and excerpts without invoking a chat model. They work in Router mode without a chat or workspace.
- **app_upload**: sequential binary chunks of at most 256 KiB, encrypted in app storage. Keep uploadId (UUID), path, mime, totalBytes and full-file sha256 constant; index starts at zero; set final on the last chunk. Changed retries and final hash mismatches are rejected. Media can use the existing 128 MiB workspace limit; individual Studio input APIs impose their own smaller limits.
- **app_resources**: list saved resources or retrieve ranges up to 256 KiB. Download using the returned `filename` and `mime`. The response includes base64, version, offsets, total length, full-file SHA-256 and chunk SHA-256. Carry version across chunks and verify the assembled hash. Encrypted media is streamed through a bounded buffer instead of loading the entire library.
- **app_cleanup**: permanently remove the endpoint’s selected temporary workspace (or all of its temporary workspaces), generated records, files, upload staging and descendant agent sandboxes after retrieval. It never removes an existing personal chat or another endpoint’s space.

Router tools use an internal workspace without a sessionId. Full/shadow operations require an authorized sessionId from app_contexts. Router mode also retains the existing venice_image/venice_media adapters where enabled; venice_studio exposes the direct Studio paths without requiring the chat-tool toggle.

The router reports the same tool schemas while Chatbox is locked and unlocked. Availability is checked at execution time. The `access` field in Studio `catalog` and `describe` reports the current lock state, background access, automatic Studio approval and permission to download. Permission changes take effect when you save and restart the endpoint. Reconnect clients that cache the previous tool list to refresh it after changing permissions or updating from a version that used catalog-only schemas during lock.

### Studio model contract

1. Call **venice_studio** with action `catalog` and a `kind`. Optionally pass an exact `model` to narrow results.
2. Use `describe` with that kind and model ID. It returns model metadata, pricing, accepted inputs, conditional requirements and an example you can validate.
3. Supply the proposed generation arguments to `validate`. It checks the catalog and, for local references, workspace inputs. It does not submit a generation. Use `quote` for pricing when offered.
4. Submit `generate` with a stable `request_id`. Keep the returned local `id` and `kind`. Check the job with `venice_studio` and `{ "action": "wait", "kind": "sound-effects", "id": "JOB_ID", "timeout_seconds": 30 }`, substituting the actual kind. `status` accepts the same job ID and kind without waiting.
5. When ready, follow the `download` call in the response. Use `app_resources` with `{ "action": "list", "generationId": "JOB_ID" }` to identify the output. For each file, call `app_resources` with `{ "action": "read", "generationId": "JOB_ID", "resourceId": "ITEM_ID", "offset": 0 }`, using `items[].id` for `ITEM_ID`. Full/shadow profiles also pass `sessionId`. Decode each `base64` chunk as binary and append in order. Use `nextOffset` and the same `version` until `nextOffset` is null. Verify SHA-256 before saving with `filename` or cleaning up the workspace.

For queued music and sound effects, pass `duration_seconds` only if the selected model accepts it. Use either lyrics, automatic lyrics or instrumental mode as supported by that model. An uploaded audio reference belongs in `references.reference_audio_urls` only when the catalog declares audio references. These are workspace paths. Mention them in the prompt as `@Audio1`, `@Audio2` and so on. The [Venice audio queue reference](https://docs.venice.ai/api-reference/endpoint/audio/queue) lists the provider limits. A rejected provider request can still return a model-specific reason after local validation.

### Additional evidence for source review

The app-wide `knowledge_verify` tool accepts `followUpSearches` values 0, 1 and 2. Zero preserves single-pass evidence retrieval. A follow-up searches local indexes only in collections represented by the submitted receipts, adding up to three revision-checked passages per round. With manual model approval, the owner approves any additional passages before the verifier receives them. Use `report.followUp` for the number of searches attempted and passages admitted. The optional rewrite and its final check bring the ceiling to five model calls.

### Linked knowledge originals

On a desktop app-wide endpoint, authorize the collections and enable **Share paths to original files in linked collections** to include a `localFile` object in `knowledge_document` and `knowledge_evidence` when the matching original still exists in the linked folder. Its `path` is the absolute desktop path, `relativePath` is relative to the collection folder, and `uri` is an encoded file URI. Resolve citation IDs through `knowledge_evidence` for the exact passage and page or line information where available.

The option is off by default. The source must match the indexed hash, and the usual collection access checks still apply. Uploaded copies, stale receipts, and originals that have moved or changed omit `localFile`. File paths are returned to the MCP caller only. The reference identifies a file on the host computer, and the client needs its own filesystem access to open it.

## Retry and shadow lifecycle

Use stable request_id values for paid or destructive operations. Identical retries within the same endpoint run share the original outcome; changing inputs under the same ID is rejected. Failed or ambiguous calls are not replayed automatically. Large results are retrieved from saved resources rather than retained indefinitely in the retry cache. After restart, a new token has no authority to replay old requests.

Router and Shadow results stay hidden from ordinary chat lists, Studio history and the media library. The app collects temporary data once per minute, including while locked when the active endpoint has background access. It reclaims a generation after it has served every byte of every output and allowed two minutes for retries. Download the whole resource promptly and check its SHA-256. Reading the final chunk alone cannot trigger deletion.

Unclaimed generations and incomplete uploads expire after an hour. Unused workspaces expire after 30 minutes of inactivity and are also eligible for cleanup after 24 hours, once current work and the retry window have ended. Active generations and agents can finish before expiry is applied. Clients may still call `app_cleanup` after saving the files to close a temporary workspace immediately. These rules apply to Router and Shadow workspaces. Authorized persistent chats keep their data.

Endpoint stop and app startup also attempt temporary cleanup. If the provider is temporarily unavailable, the app drops expired local audio or video bytes and keeps the queue metadata needed to retry remote deletion. Protected storage that the app cannot open is retried after unlock. If the app is force-quit, the remaining cleanup runs at the next launch.

Queue cleanup uses the original Venice endpoint/key and its existing completion API. Local cleanup does not promise secure erasure from SSD backups or deletion unsupported by the provider. In particular, cloned voices currently expire according to Venice retention; removing their local handles is not immediate remote voice deletion. No automatic retry starts another paid generation.

Provider credentials never enter client configuration, model discovery or normal tool responses. The existing credential-redaction layer also covers app-wide results. Resource access still checks app/project locks, workspace switches, relative paths and granted capabilities. Browser Origin headers and unexpected Host headers remain rejected. HTTP requests are limited to 512 KiB, eight operations per endpoint, five minutes per request and bounded responses.

---

## Existing single-chat sharing details

The desktop app can act as an opt-in MCP server. Open **Work Mode → MCP → Share this chat through MCP** and select **Manage chat sharing**. Choose permissions and the two optional lifecycle settings, then start sharing. Settings → MCP lists active chat shares and lets you stop one or all of them.

The server binds only to `127.0.0.1`. Copy the client configuration into a trusted local MCP application supporting **Streamable HTTP** and an Authorization header. The copied configuration contains a local access token; it does not contain provider API keys. A typical configuration shape is:

```json
{
  "mcpServers": {
    "chatbox-venice": {
      "url": "http://127.0.0.1:YOUR_PORT/mcp",
      "headers": { "Authorization": "Bearer YOUR_LOCAL_TOKEN" }
    }
  }
}
```

Use the actual copied values and your client’s configuration format. Port `0` selects a free port; an explicit unprivileged port is useful for a fixed client setup. A new manual sharing run creates a new token. Automatic startup uses the saved device-encrypted token with a fresh internal grant. **Stop sharing** revokes the grant, cancels pending requests and disables the saved startup option. An opted-in listener can stay connected through app lock, and chat tools and resources become available after unlock. Android can connect to MCP servers. Use the desktop app to host local listeners.

## Permissions

Only file reading is selected initially. Grant each additional capability deliberately:

| Permission | What the external client receives |
| --- | --- |
| Read files/media | This chat’s resource list and bounded file content through MCP tools/resources. No automatic chat transcript export. |
| Write files | Create, change, import, deliver and permanently delete managed session files. |
| Execute code | The same isolated `session_js` and optional `session_python` runtimes used in the app. Requires file read/write access. |
| Text models | `app_models` and `app_model`, using configured text models and explicit messages. No implicit chat history or recursive model tool calls. |
| Automatic model calls | Explicitly allows text model charges without a new app dialog for each call. Off by default. |
| Venice Studio | Existing `venice_image` and `venice_media` tools, including their current chat approval policy and enabled media modules. |
| Web search | The configured Chatbox search/link tools, using their existing provider configuration. |
| Other MCP services | Tools from enabled MCP clients, including desktop stdio services. These services retain their own authority and may access data outside the shared chat. |
| Multi-agent | Opt-in `agent_catalog`, `agent_tree` and the same spawn/status/message/wait/result/file/stop tools used in Work chats. Authorizes model charges for workers and their configured guardians. Off by default and independent of direct `app_model` approval. |

Workspace file/code tools also respect the chat’s workspace enable switch. Python additionally requires installation and that chat’s Python flag. Model discovery follows Venice’s selected catalog/privacy restrictions; model calls inherit chat privacy and cannot switch from a restricted Venice chat to another provider. A missing or incompatible model fails explicitly. An approval is rechecked against configuration changes before sending.

The app’s internal Venice MCP remains an in-memory transport, without an HTTP port. Existing desktop stdio and remote MCP client support is unchanged. Sharing does not install an external MCP service, expose a terminal, or enable disabled Venice modules.

## Delegate through the multi-agent group

First enable **multi-agent mode in the shared Work chat**, select the dedicated agents and nested-agent permissions there, then select **Run and manage this Work chat’s agents** in the local MCP sharing permissions. This does not let an external client change the agent library, model configuration, guardians, nested permissions or maximum depth of three. `agent_catalog` lists only the permitted dedicated profiles, their inherited tool names and guardian presence; system prompts are not returned.

`agent_tree` shows the complete tree for that chat, including nested run IDs, status, model, parent and sandbox IDs. It returns metadata only. `agent_spawn` creates a direct worker and returns immediately. Use `agent_wait` to wait at most 45 seconds, `agent_status` for a snapshot, and `agent_result` for a guardian-reviewed summary. `agent_files` lists bounded file metadata from a direct child sandbox after guardian review and requires the file read grant; use `agent_file` to copy chosen files through a separate review of the actual bytes. `agent_message` sends an explicit follow-up to an idle direct worker. `agent_stop` cancels that worker and its descendants. Controls are limited to direct workers created by the current sharing grant. Nested workers remain under their own caller; seeing a sandbox ID does not grant raw file or transcript access.

Dedicated workers receive an isolated sandbox and explicitly supplied task context. On-demand workers share the root file workspace and selected model. Workers and nested workers inherit the intersection of the chat’s policy, the dedicated agent’s configuration and **the features shared through MCP**. In particular, read-only sharing stays read-only inside workers; delegation cannot turn on code execution, web search, Venice Studio or forwarded MCP services. `agent_file` additionally requires both file read and write grants and reviews the exact immutable bytes through the applicable guardians before copying. No overwrite is allowed.

Generated media remains associated with the child chat that created it. `agent_files` distinguishes shared workspace `files` from that child’s `resources`; it returns at most 50 entries by default (configurable up to 100) and a `nextOffset` for pagination. To retrieve a generated result from an on-demand child, call `agent_file` with `direction: "from-agent"`, `sourceArea: "resources"`, its listed `sourcePath`, and a new `targetPath` in the caller’s workspace. This copies the existing local bytes after review; it does not regenerate or download another paid result. Ordinary shared workspace files require no transfer.

A guardian refusal is returned to the external calling agent as `{ "blocked": true, "error": "…" }`, without the blocked result or file payload. The app also records the refusal. Do not retry by renaming, encoding or routing the same material through another worker. A guardian is a model-based check, not a proof that data is anonymous.

Starting app-managed agents and MCP-managed agents concurrently in the same root workspace is disallowed. Finish existing app workers before starting delegation through MCP; stop MCP sharing before returning control to the app orchestrator. Stopping sharing, locking, quitting, or revoking the grant cancels its workers and descendants; an in-flight provider request may already have incurred a charge. A new token cannot resume workers from an older grant. Changing the root model or multi-agent configuration requires restarting sharing. Saved files and completed runs remain in the chat.

## Trust and practical limits

Treat the local token as a password for the granted capabilities. A trusted external agent can read authorized decrypted content and send it elsewhere using its own tools. E2EE on the app-to-Venice connection does not control what that external client does. The HTTP endpoint is local and authenticated; it is not a LAN/cloud server or an HTTPS remote relay. Browser Origin headers and unexpected Host headers are rejected, and cookies are not authentication.

Provider credentials remain in the existing app configuration. Responses omit auth fields, redact known configured credential strings, and keep model-provider failures generic. Forwarding a separately configured MCP service is an additional trust decision; do not enable it for an untrusted client. Direct self-forwarding is excluded and recursive MCP forwarding is blocked.

Requests are bounded to 512 KiB, eight concurrent operations and a five-minute request timeout. File resources transferred over MCP are limited to 8 MiB; export larger media through the app. Code keeps its own shorter deadlines and file/memory bounds. The server does not retry paid calls automatically; external clients must also avoid retrying ambiguous paid requests. A job already accepted by Venice can continue after a local cancellation.

The tests use a real MCP SDK client against the loopback server, plus app-adapter simulations for model approvals, privacy filtering, argument validation, file scope, credential redaction and revocation. They do not send real company data or pay for media generation.
