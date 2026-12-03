// Client-side API — talks to the Next.js proxy at /api/rc/* (never the gateway directly).
import type {
  ChannelConnectResult,
  ChannelDisconnectResult,
  ChannelsInfo,
  ClawHubSkill,
  CronJob,
  CronList,
  CronRun,
  CronSchedule,
  DoctorResult,
  GatewayConfig,
  Insights,
  KbDocument,
  KbDocumentDetail,
  KbDocumentIntelligence,
  KbGraph,
  KbGroup,
  KbReExtractResult,
  KnowledgeStatus,
  MemoryEntry,
  MemoryStats,
  ModelCatalog,
  Personality,
  PersonaPreset,
  ProviderInfo,
  SearchResult,
  SecretsInfo,
  SessionDetail,
  SessionFork,
  SessionSummary,
  Skill,
  StatusInfo,
  TelegramConnectResult,
} from "./types";

/**
 * A non-2xx response, carrying the parsed body so callers can act on a
 * structured error instead of only its message.
 *
 * `message` is unchanged from what `rc` used to throw, so every existing
 * `catch (e) { toast(e.message) }` behaves exactly as before.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/** The gateway's `error` code when a provider refuses the API key it was given. */
export const PROVIDER_AUTH_FAILED = "provider_auth_failed";

/** The gateway's `error` code when a provider has no API key at all. */
export const PROVIDER_KEY_MISSING = "provider_key_missing";

function isProviderAuthFailed(body: unknown): boolean {
  return typeof body === "object" && body !== null && "error" in body && body.error === PROVIDER_AUTH_FAILED;
}

function isProviderKeyMissing(body: unknown): boolean {
  return typeof body === "object" && body !== null && "error" in body && body.error === PROVIDER_KEY_MISSING;
}

/**
 * The sentence for a provider that rejected the key, with the gateway's detail
 * after it when there is one. Shared so every caller words the failure alike.
 * `rc` puts the error code in the message when the body has no detail, so the
 * code is not a detail and is dropped here.
 */
export function providerKeyRejectedMessage(detail: string): string {
  const sentence = "The provider rejected its API key; update the key in Providers.";
  const d = detail.trim();
  return d && d !== PROVIDER_AUTH_FAILED ? `${sentence} (${d})` : sentence;
}

/**
 * The sentence for a provider that has no API key, naming the provider and
 * the setting from the gateway's detail ("provider openrouter: API key not
 * set; set OPENROUTER_API_KEY or store a key in config"). Shared so every
 * panel words it alike. A detail that names neither still keeps its text in
 * a parenthetical rather than dropping the gateway's words.
 */
export function providerKeyMissingMessage(detail: string): string {
  const d = detail.trim();
  const clean = d === PROVIDER_KEY_MISSING ? "" : d;
  const provider = /provider\s+(.+?): API key not set/.exec(clean)?.[1];
  const env = /set\s+([A-Z][A-Z0-9_]*)(?:\s+or\b|$)/.exec(clean)?.[1];
  if (provider && env) {
    return `No API key is set for ${provider}. Add it in Providers (${env}).`;
  }
  if (provider) {
    return `No API key is set for ${provider}. Add it in Providers.`;
  }
  const sentence = "No API key is set for the provider. Add it in Providers.";
  return clean ? `${sentence} (${clean})` : sentence;
}

/**
 * An operator-facing sentence for a failed request.
 *
 * `ApiError` has carried `status` and the parsed `body` since it was written,
 * and its comment says callers can act on it — but two of roughly twenty-two
 * mutation handlers did, and the rest flattened it to `.message`. So a session
 * expiry, a restarting gateway and a genuine 400 all rendered identically, and
 * the operator had no way to tell "log in again" from "wait a moment" from
 * "your input was wrong".
 */
export function describeApiError(e: unknown): string {
  if (!(e instanceof ApiError)) {
    return e instanceof Error ? e.message : String(e);
  }
  // Checked before the status: the gateway answers this code with a 502, and
  // the key is the cause, not an outage.
  if (isProviderAuthFailed(e.body)) {
    return providerKeyRejectedMessage(e.message);
  }
  if (isProviderKeyMissing(e.body)) {
    return providerKeyMissingMessage(e.message);
  }
  switch (e.status) {
    case 401:
    case 403:
      return `Not authorised; sign in again. (${e.message})`;
    case 502:
    case 503:
    case 504: {
      // The proxy's own 502 body says "the gateway is unreachable", which
      // rendered as "…unreachable; it may be restarting. (the gateway is
      // unreachable)". Keep the parenthetical only when it adds something.
      const base = "The gateway is unreachable; it may be restarting.";
      const m = e.message.trim();
      // The proxy's outage body says "could not reach the RantaiClaw gateway";
      // restating it in the parenthetical said the same thing twice.
      return !m || /gateway is unreachable|could not reach/i.test(m) ? base : `${base} (${m})`;
    }
    default:
      return e.message;
  }
}

async function rc<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/rc/${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) {
    // Check status BEFORE parsing: a non-JSON error body (a proxy 502/504 HTML
    // page, a plain-text gateway error) would otherwise throw a SyntaxError with
    // no `status`, so `describeApiError`'s 401/403 and 502/503/504 branches —
    // written for exactly these failures — became unreachable.
    let parsed: unknown = null;
    let detail: unknown = res.statusText;
    try {
      parsed = text ? JSON.parse(text) : null;
      const obj = parsed as { detail?: unknown; error?: unknown } | null;
      detail = obj?.detail || obj?.error || res.statusText;
    } catch {
      detail = text.slice(0, 200) || res.statusText;
    }
    throw new ApiError(
      typeof detail === "string" ? detail : JSON.stringify(detail),
      res.status,
      parsed,
    );
  }
  return (text ? JSON.parse(text) : null) as T;
}

export const api = {
  status: () => rc<StatusInfo>("status"),
  // `skipped` names the live probes a brief-mode run leaves out
  // (provider.ping, channels.auth, mcp.startup), so the panel can say so.
  doctor: () => rc<{ results: DoctorResult[]; skipped?: string[] }>("doctor"),
  insights: () => rc<Insights>("insights"),
  // `source` narrows to one origin (`channel` for recorded channel
  // conversations). An older gateway ignores it and answers as before.
  sessions: (limit = 100, offset = 0, source?: string) =>
    rc<{ sessions: SessionSummary[]; count: number; offset?: number; total?: number }>(
      `sessions?${new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
        ...(source ? { source } : {}),
      })}`,
    ),
  session: (id: string) =>
    rc<SessionDetail>(`sessions/${encodeURIComponent(id)}`),
  searchSessions: (query: string, limit = 30, source?: string) =>
    rc<{ results: SearchResult[]; count: number }>("sessions/search", {
      method: "POST",
      body: JSON.stringify({ query, limit, ...(source ? { source } : {}) }),
    }),
  setSessionTitle: (id: string, title: string) =>
    rc<{ id: string; title: string }>(
      `sessions/${encodeURIComponent(id)}/title`,
      {
        method: "PUT",
        body: JSON.stringify({ title }),
      },
    ),
  // Deleting a channel session removes its whole conversation, and the gateway
  // answers 409 while a turn for that conversation is running. The two extra
  // fields are absent on an older gateway.
  deleteSession: (id: string) =>
    rc<{
      deleted: boolean;
      id: string;
      conversation_key?: string;
      sessions_removed?: number;
    }>(`sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  /** Branch a new session from an existing one. The parent is left open; the
   *  child carries `parent_session_id` and a system message naming the origin. */
  forkSession: (id: string, note?: string) =>
    rc<SessionFork>(`sessions/${encodeURIComponent(id)}/fork`, {
      method: "POST",
      body: JSON.stringify({ note }),
    }),
  skills: () => rc<{ skills: Skill[]; count: number }>("skills"),
  memory: (
    limit = 100,
    offset = 0,
    opts: { q?: string; category?: string; place?: string } = {},
  ) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    // Absent params mean "no filter" server-side, so only send what narrows.
    if (opts.q?.trim()) params.set("q", opts.q.trim());
    if (opts.category) params.set("category", opts.category);
    // `private` or a conversation key; an older gateway ignores it.
    if (opts.place) params.set("place", opts.place);
    return rc<{
      entries: MemoryEntry[];
      count: number;
      total: number;
      listed: number;
      offset: number;
    }>(`memory?${params}`);
  },
  personality: () => rc<Personality>("personality"),
  personalityPresets: () =>
    rc<{ presets: PersonaPreset[] }>("personality/presets"),
  setPersonality: (body: {
    preset?: string;
    name?: string;
    role?: string;
    tone?: string;
    avoid?: string;
    timezone?: string;
    always_on_kbs?: string[];
  }) =>
    rc<Personality>("personality", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  /** Resolve an in-browser tool-approval modal raised mid-chat (WebModal backend).
   *  `always` (approve only) allowlists the tool for the rest of the session so it
   *  stops prompting; deny cancels the whole turn. */
  resolveApproval: (id: string, approve: boolean, always = false) =>
    rc<{ resolved: boolean; id: string; approved: boolean; always?: boolean }>(
      `approvals/${encodeURIComponent(id)}`,
      { method: "POST", body: JSON.stringify({ approve, always }) },
    ),
  channels: () => rc<ChannelsInfo>("channels"),
  // Experimental: connect a Telegram channel from the console. The gateway
  // validates the token against Telegram (getMe) before persisting it.
  connectTelegram: (bot_token: string, allowed_users: string[]) =>
    rc<TelegramConnectResult>("channels/telegram", {
      method: "POST",
      body: JSON.stringify({ bot_token, allowed_users }),
    }),
  // Update the allowlist of an already-connected Telegram channel without
  // re-sending the bot token (the gateway keeps the saved token).
  updateTelegramAllowlist: (allowed_users: string[]) =>
    rc<TelegramConnectResult>("channels/telegram", {
      method: "POST",
      body: JSON.stringify({ allowed_users }),
    }),
  disconnectTelegram: () =>
    rc<{ disconnected: boolean; channel: string; restarts_runtime?: boolean }>(
      "channels/telegram",
      {
        method: "DELETE",
      },
    ),
  // Discord and Slack, mirroring the Telegram trio above. The gateway validates
  // a supplied bot token against the platform before persisting it, and an
  // omitted token keeps the saved one — which is what lets an allowlist be
  // edited without the operator re-typing a secret.
  //
  // The optional fields are sent only when set. The gateway reads an absent
  // field as "leave the saved value alone", so sending an empty string would
  // clear a guild or channel filter the operator never touched.
  connectDiscord: (bot_token: string, allowed_users: string[], guild_id?: string) =>
    rc<ChannelConnectResult>("channels/discord", {
      method: "POST",
      body: JSON.stringify({
        bot_token,
        allowed_users,
        ...(guild_id?.trim() ? { guild_id: guild_id.trim() } : {}),
      }),
    }),
  updateDiscordAllowlist: (allowed_users: string[]) =>
    rc<ChannelConnectResult>("channels/discord", {
      method: "POST",
      body: JSON.stringify({ allowed_users }),
    }),
  disconnectDiscord: () =>
    rc<ChannelDisconnectResult>("channels/discord", { method: "DELETE" }),
  // Two credentials, and they are not interchangeable: the bot token
  // authenticates API calls, the app token opens Socket Mode. The gateway
  // shape-checks the app token and refuses a malformed one rather than saving
  // it with a warning.
  connectSlack: (
    bot_token: string,
    app_token: string,
    allowed_users: string[],
    channel_id?: string,
  ) =>
    rc<ChannelConnectResult>("channels/slack", {
      method: "POST",
      body: JSON.stringify({
        bot_token,
        ...(app_token.trim() ? { app_token: app_token.trim() } : {}),
        allowed_users,
        ...(channel_id?.trim() ? { channel_id: channel_id.trim() } : {}),
      }),
    }),
  updateSlackAllowlist: (allowed_users: string[]) =>
    rc<ChannelConnectResult>("channels/slack", {
      method: "POST",
      body: JSON.stringify({ allowed_users }),
    }),
  disconnectSlack: () =>
    rc<ChannelDisconnectResult>("channels/slack", { method: "DELETE" }),
  // Plan 367/369: WhatsApp Web shares the connect/disconnect shape
  // with the other channels but the field is `allowed_numbers` (not
  // `allowed_users`) and the credential is a session file the console
  // never touches. Pair lives on a dedicated SSE route at
  // `/api/whatsapp-web/pair`; the buffered rc proxy can't relay it.
  // Allowlist-only edits POST here with no token; the gateway applies
  // them live through Channel::apply_allowed_senders, the same hook
  // Telegram/Discord/Slack use.
  updateWhatsappWebAllowlist: (allowed_numbers: string[]) =>
    rc<ChannelConnectResult>("channels/whatsapp_web", {
      method: "POST",
      body: JSON.stringify({ allowed_numbers }),
    }),
  disconnectWhatsappWeb: () =>
    rc<ChannelDisconnectResult>("channels/whatsapp_web", { method: "DELETE" }),
  // Plan 381: Lark, a credential channel like Discord and Slack. `use_feishu`
  // is always sent explicitly (D-2: international is the default, `false`) —
  // unlike the optional string fields below, a boolean has no natural "leave
  // it alone" absence, so omitting it would read as a region change.
  connectLark: (
    app_id: string,
    app_secret: string,
    allowed_users: string[],
    use_feishu: boolean,
    encrypt_key?: string,
    verification_token?: string,
  ) =>
    rc<ChannelConnectResult>("channels/lark", {
      method: "POST",
      body: JSON.stringify({
        app_id,
        app_secret,
        allowed_users,
        use_feishu,
        ...(encrypt_key?.trim() ? { encrypt_key: encrypt_key.trim() } : {}),
        ...(verification_token?.trim()
          ? { verification_token: verification_token.trim() }
          : {}),
      }),
    }),
  updateLarkAllowlist: (allowed_users: string[]) =>
    rc<ChannelConnectResult>("channels/lark", {
      method: "POST",
      body: JSON.stringify({ allowed_users }),
    }),
  disconnectLark: () =>
    rc<ChannelDisconnectResult>("channels/lark", { method: "DELETE" }),
  providers: () =>
    rc<{ providers: ProviderInfo[]; count: number }>("providers"),
  // Model catalog for a provider — resolved by the gateway from the SAME on-disk
  // cache + curated fallback the TUI uses, so the UI never drifts. `source` is
  // "cache" | "curated"; `refreshProviderModels` repopulates the cache from the
  // live provider API (mirrors `rantaiclaw models refresh`).
  providerModels: (id: string) =>
    rc<ModelCatalog>(`providers/${encodeURIComponent(id)}/models`),
  refreshProviderModels: (id: string) =>
    rc<ModelCatalog>(`providers/${encodeURIComponent(id)}/models/refresh`, {
      method: "POST",
    }),
  cron: () => rc<CronList>("cron"),
  createCron: (body: {
    schedule: CronSchedule;
    job_type?: "agent" | "shell";
    prompt?: string;
    command?: string;
    name?: string;
    model?: string;
    session_target?: "isolated" | "main";
    delete_after_run?: boolean;
    // `warning` is present (additive) when a shell job was created but its
    // command would be refused by the scheduler's fire-time gate, so it will not
    // run on its schedule.
  }) =>
    rc<CronJob & { warning?: string }>("cron", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateCron: (
    id: string,
    body: {
      enabled?: boolean;
      name?: string;
      prompt?: string;
      command?: string;
      model?: string;
      schedule?: CronSchedule;
      session_target?: "isolated" | "main";
      delete_after_run?: boolean;
    },
  ) =>
    rc<CronJob>(`cron/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteCron: (id: string) =>
    rc<{ id: string; deleted: boolean }>(`cron/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  // No `approved` flag: the gateway accepts `?approved=true` but the fire-time
  // gate re-checks without it, so an "approved" run is refused all the same.
  runCron: (id: string) =>
    rc<{ id: string; success: boolean; output: string }>(`cron/${encodeURIComponent(id)}/run`, {
      method: "POST",
    }),
  cronRuns: (id: string, limit = 50) =>
    rc<{ runs: CronRun[]; count: number }>(
      `cron/${encodeURIComponent(id)}/runs?limit=${limit}`,
    ),
  // Skill routes address by `slug` (the directory name), not by `name`. The
  // gateway runs the path parameter through `validate_slug`, which rejects
  // spaces — so a skill whose display name is "Kopi Pagi" is only reachable at
  // `kopi-pagi`. Passing `name` here 400s for every skill written by hand.
  setSkillEnabled: (slug: string, enabled: boolean) =>
    rc<{ name: string; enabled: boolean }>(
      `skills/${encodeURIComponent(slug)}/enabled`,
      {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      },
    ),
  // Raw SKILL.md. Both refuse (403) any skill the user did not author — its
  // body becomes the agent's standing instructions, so only skills they own
  // are editable here.
  skillContent: (slug: string) =>
    rc<{ slug: string; name: string; content: string }>(
      `skills/${encodeURIComponent(slug)}/content`,
    ),
  saveSkillContent: (slug: string, content: string) =>
    rc<{ slug: string; name: string; written: boolean }>(
      `skills/${encodeURIComponent(slug)}/content`,
      {
        method: "PUT",
        body: JSON.stringify({ content }),
      },
    ),
  // Creating takes the display name — the slug does not exist yet, and the
  // server derives it from the `name:` inside `content`.
  createSkill: (name: string, content: string) =>
    rc<{ name: string; slug: string; created: boolean }>("skills", {
      method: "POST",
      body: JSON.stringify({ name, content }),
    }),
  // ClawHub registry: browse top-by-stars, or search with q. Goes via the Next
  // /api/clawhub proxy (not the gateway). `fresh` bypasses the proxy's
  // ten-minute browse cache, so an explicit Refresh refreshes. Failures throw
  // an `ApiError` carrying the status and the proxy's body for
  // `describeHubError`; they must not be read by `describeApiError`, whose
  // 502 branch blames a gateway that is not on this path.
  clawhub: async (
    q?: string,
    opts: { fresh?: boolean } = {},
  ): Promise<{ items: ClawHubSkill[] }> => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (opts.fresh) params.set("fresh", "1");
    const qs = params.toString();
    const res = await fetch(`/api/clawhub${qs ? `?${qs}` : ""}`);
    const text = await res.text();
    let d: { items?: ClawHubSkill[]; detail?: string; error?: string } = {};
    try {
      d = text ? JSON.parse(text) : {};
    } catch {
      d = {};
    }
    if (!res.ok) {
      throw new ApiError(d.detail || d.error || res.statusText || "ClawHub error", res.status, d);
    }
    return { items: d.items ?? [] };
  },
  // `reference` is a bare slug or the publisher-qualified `@owner/slug`.
  // A bare slug that several publishers share comes back as `409
  // ambiguous_skill_slug` with the candidates on `ApiError.body.matches` —
  // the gateway never picks a publisher for us.
  installSkill: (reference: string) =>
    rc<{ slug: string; installed: boolean }>("skills/install", {
      method: "POST",
      body: JSON.stringify({ slug: reference }),
    }),
  uninstallSkill: (slug: string) =>
    rc<{ name: string; removed: boolean }>(
      `skills/${encodeURIComponent(slug)}`,
      {
        method: "DELETE",
      },
    ),
  config: () => rc<GatewayConfig>("config"),
  setConfigModel: (body: {
    provider?: string;
    model?: string;
    temperature?: number;
  }) =>
    rc<{
      default_provider: string | null;
      default_model: string | null;
      default_temperature: number;
      /** Present when the switched provider has no usable credential yet. */
      warning?: string;
    }>("config/model", { method: "PUT", body: JSON.stringify(body) }),
  setAutonomy: (body: {
    level?: string;
    /** The preset to apply, by name; the server applies it before the fields below. */
    preset?: string;
    auto_approve?: string[];
    always_ask?: string[];
    allowed_commands?: string[];
    forbidden_paths?: string[];
    max_actions_per_hour?: number;
    max_cost_per_day_cents?: number;
    workspace_only?: boolean;
    block_high_risk_commands?: boolean;
    require_approval_for_medium_risk?: boolean;
  }) =>
    rc<Record<string, unknown>>("config/autonomy", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  addMcpServer: (
    name: string,
    body: { command: string; args?: string[]; env?: Record<string, string> },
  ) =>
    rc<{ name: string; added: boolean; count: number }>(
      `config/mcp_servers/${encodeURIComponent(name)}`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  deleteMcpServer: (name: string) =>
    rc<{ name: string; removed: boolean; count: number }>(
      `config/mcp_servers/${encodeURIComponent(name)}`,
      { method: "DELETE" },
    ),
  addMemory: (body: {
    content: string;
    key?: string;
    category?: string;
    session_id?: string;
  }) =>
    rc<{ key: string; stored: boolean; notes: string[] }>("memory", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteMemory: (key: string) =>
    rc<{ key: string; removed: boolean }>(`memory/${encodeURIComponent(key)}`, {
      method: "DELETE",
    }),
  /** Backend name, store-wide count and health: the verdict band reads this. */
  memoryStats: () => rc<MemoryStats>("memory/stats"),
  /** One entry by key: 200 with the entry, or a 404 `not_found` `ApiError`. */
  getMemory: (key: string) =>
    rc<{
      key: string;
      content: string;
      category: string;
      timestamp: number | string | null;
      session_id: string | null;
    }>(`memory/${encodeURIComponent(key)}`),
  secrets: () => rc<SecretsInfo>("secrets"),
  setSecrets: (body: { api_key?: string; api_url?: string }) =>
    rc<{ ok: boolean; api_key_present: boolean }>("secrets", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  // ---- Knowledge Base groups (a "Knowledge Base" == a group) ----
  kbGroups: () => rc<KbGroup[]>("kb/groups"),
  kbCreateGroup: (body: {
    name: string;
    description?: string;
    color?: string;
  }) =>
    rc<KbGroup>("kb/groups", { method: "POST", body: JSON.stringify(body) }),
  kbUpdateGroup: (
    id: string,
    body: { name?: string; description?: string; color?: string },
  ) =>
    rc<KbGroup>(`kb/groups/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  kbDeleteGroup: (id: string) =>
    rc<{ id: string; deleted: boolean }>(
      `kb/groups/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    ),
  kbGroupDocuments: (id: string) =>
    rc<KbDocument[]>(`kb/groups/${encodeURIComponent(id)}/documents`),
  // Fetch a single document's full record (including `content`, the full
  // extracted text) for the viewer's Preview tab.
  kbGetDocument: (docId: string) =>
    rc<KbDocumentDetail>(`kb/documents/${encodeURIComponent(docId)}`),
  kbAddDocToGroup: (id: string, docId: string) =>
    rc<{ ok: boolean }>(`kb/groups/${encodeURIComponent(id)}/documents`, {
      method: "POST",
      body: JSON.stringify({ document_id: docId }),
    }),
  kbRemoveDocFromGroup: (id: string, docId: string) =>
    rc<{ ok: boolean }>(
      `kb/groups/${encodeURIComponent(id)}/documents/${encodeURIComponent(docId)}`,
      { method: "DELETE" },
    ),
  // Delete a document from the library entirely (soft-delete by default: it stops
  // being retrieved and leaves every KB). Distinct from kbRemoveDocFromGroup, which
  // only unlinks the doc from one group and leaves the row active.
  kbDeleteDocument: (docId: string) =>
    rc<{ id: string; mode: string }>(
      `kb/documents/${encodeURIComponent(docId)}`,
      {
        method: "DELETE",
      },
    ),
  // ---- KB Document Intelligence (SP-2 entity/relation graph) ----
  kbGraph: (opts?: { group?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (opts?.group) q.set("group", opts.group);
    if (opts?.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return rc<KbGraph>(`kb/graph${qs ? `?${qs}` : ""}`);
  },
  kbDocumentIntelligence: (docId: string) =>
    rc<KbDocumentIntelligence>(
      `kb/documents/${encodeURIComponent(docId)}/intelligence`,
    ),
  kbReExtractDocument: (docId: string) =>
    rc<KbReExtractResult>(
      `kb/documents/${encodeURIComponent(docId)}/re-extract`,
      { method: "POST" },
    ),
  // ---- Knowledge Base credentials ([knowledge] config) ----
  getKnowledge: () => rc<KnowledgeStatus>("config/knowledge"),
  setKnowledge: (body: {
    enabled?: boolean;
    embedding_api_key?: string;
    vision_api_key?: string;
  }) =>
    rc<{ enabled?: boolean; embedding_configured: boolean; vision_configured: boolean }>(
      "config/knowledge",
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    ),
};
