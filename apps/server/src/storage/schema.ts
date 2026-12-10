const SCHEMA_VERSION = "7";

const WORKSPACE_REVISIONS_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS tock_workspace_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL,
    patch TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workspace_revisions_path ON tock_workspace_revisions(path, id DESC)`,
];

const CREATE_FILES_FTS_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS tock_files_fts USING fts5(
  file_id UNINDEXED,
  name,
  mime UNINDEXED,
  text,
  created_at UNINDEXED,
  tokenize='porter unicode61'
)`;

const V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS tock_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    max_subagents INTEGER NOT NULL DEFAULT 3,
    model TEXT,
    background_model TEXT,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    proactive_heartbeat INTEGER NOT NULL DEFAULT 0,
    quiet_hours_start TEXT,
    quiet_hours_end TEXT,
    morning_brief_time TEXT DEFAULT '08:00',
    memory_paused INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_memory_core (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    content TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_memory_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL,
    source TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_memory_items (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT 'other',
    content TEXT NOT NULL,
    keywords TEXT NOT NULL DEFAULT '',
    source_session_id TEXT,
    channel_id TEXT,
    superseded_by TEXT,
    embedding BLOB,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_memory_failures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    error TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS tock_memory_fts USING fts5(
    id UNINDEXED,
    content,
    keywords,
    tokenize='porter unicode61'
  )`,
  `CREATE TABLE IF NOT EXISTS tock_channel_memory (
    channel_id TEXT PRIMARY KEY,
    content TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_channel_memory_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    source TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_secrets (
    name TEXT PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    scopes TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL DEFAULT '',
    ciphertext_b64 TEXT NOT NULL,
    iv_b64 TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_routines (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    trigger_kind TEXT,
    schedule TEXT NOT NULL,
    schedule_type TEXT NOT NULL,
    prompt TEXT NOT NULL,
    check_script TEXT,
    quiet_if_unchanged INTEGER NOT NULL DEFAULT 1,
    last_hash TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    scheduler_job_id TEXT,
    last_run_at INTEGER,
    channel_id TEXT,
    watch_kind TEXT,
    watch_target TEXT,
    auto_delete_on_match INTEGER NOT NULL DEFAULT 0,
    surface_id TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_routine_runs (
    id TEXT PRIMARY KEY,
    routine_id TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    changed INTEGER NOT NULL DEFAULT 0,
    woke_model INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    summary TEXT,
    session_id TEXT,
    operation_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS tock_mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    headers_json TEXT NOT NULL DEFAULT '{}',
    auth_mode TEXT NOT NULL DEFAULT 'headers',
    manager_server_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    tool_count INTEGER,
    checked_at INTEGER,
    last_error TEXT,
    last_failure_kind TEXT,
    allow_tools_json TEXT,
    deny_tools_json TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_mcp_tools (
    server_name TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    input_schema_json TEXT NOT NULL DEFAULT '{}',
    read_only INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (server_name, tool_name)
  ) WITHOUT ROWID`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS tock_mcp_tools_fts USING fts5(
    server_name UNINDEXED,
    tool_name,
    description,
    tokenize='porter unicode61'
  )`,
  `CREATE TABLE IF NOT EXISTS tock_webhooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    secret_name TEXT NOT NULL,
    filter_script TEXT,
    channel_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_webhook_deliveries (
    hook_id TEXT NOT NULL,
    delivery_id TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (hook_id, delivery_id)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS tock_webhook_errors (
    id TEXT PRIMARY KEY,
    hook_id TEXT NOT NULL,
    delivery_id TEXT NOT NULL,
    filter_script TEXT,
    error TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_files (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    storage_kind TEXT NOT NULL,
    r2_key TEXT,
    blob_data BLOB,
    extracted_json TEXT,
    session_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  CREATE_FILES_FTS_SQL,
  `CREATE TABLE IF NOT EXISTS tock_skills (
    name TEXT PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    commit_sha TEXT,
    body_md TEXT NOT NULL,
    files_json TEXT NOT NULL DEFAULT '{}',
    channels_json TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_push_subs (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    last_delivered_at INTEGER,
    failed_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS tock_notification_queue (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    urgency TEXT NOT NULL DEFAULT 'normal',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_subagents (
    task_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    parent_thread_id TEXT NOT NULL DEFAULT '',
    child_thread_id TEXT NOT NULL DEFAULT '',
    call_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    launch_index INTEGER NOT NULL DEFAULT 0,
    hue TEXT NOT NULL DEFAULT '#A78BFA',
    model TEXT,
    thinking_level TEXT,
    status TEXT NOT NULL DEFAULT 'running',
    progress TEXT,
    result TEXT,
    ended_at INTEGER,
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS tock_threads (
    id TEXT PRIMARY KEY,
    session TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    title TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    unread INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    folder TEXT,
    snoozed_until INTEGER,
    icon TEXT,
    tone TEXT,
    title_source TEXT,
    read_at INTEGER NOT NULL DEFAULT 0,
    reply_at INTEGER NOT NULL DEFAULT 0,
    settled_at INTEGER,
    unsettled_at INTEGER,
    summary_title TEXT NOT NULL DEFAULT '',
    preview TEXT NOT NULL DEFAULT '',
    message_count INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER,
    mine INTEGER NOT NULL DEFAULT 0,
    summary_at INTEGER,
    brief TEXT,
    model TEXT,
    thinking_level TEXT,
    allowed_mcp_json TEXT,
    allowed_skills_json TEXT,
    email_alias TEXT,
    parent_thread_id TEXT,
    thread_kind TEXT NOT NULL DEFAULT 'channel'
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS tock_notes (
    id TEXT PRIMARY KEY,
    chat TEXT,
    tone TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    at INTEGER NOT NULL,
    read INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS tock_pipelines (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    steps_json TEXT NOT NULL,
    cron TEXT,
    scheduler_job_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_pipeline_runs (
    id TEXT PRIMARY KEY,
    pipeline_id TEXT NOT NULL,
    status TEXT NOT NULL,
    current_step INTEGER NOT NULL DEFAULT 0,
    steps_json TEXT NOT NULL,
    input_text TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    error TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS tock_workspace_files (
    path TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    size INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_workspace_folders (
    path TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_reported_items (
    key TEXT PRIMARY KEY,
    channel_id TEXT,
    summary TEXT NOT NULL DEFAULT '',
    reported_at INTEGER NOT NULL,
    expires_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS tock_surfaces (
    id TEXT PRIMARY KEY,
    channel_id TEXT,
    title TEXT NOT NULL,
    spec_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_email_threads (
    id TEXT PRIMARY KEY,
    channel_id TEXT,
    message_id TEXT,
    from_addr TEXT NOT NULL,
    to_addr TEXT NOT NULL,
    subject TEXT NOT NULL,
    received_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'proposed',
    channel_id TEXT,
    source TEXT NOT NULL DEFAULT 'agent',
    summary TEXT NOT NULL DEFAULT '',
    due_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    completed_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS tock_deliverables (
    id TEXT PRIMARY KEY,
    task_id TEXT,
    channel_id TEXT,
    kind TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    sources_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_html_visuals (
    id TEXT PRIMARY KEY,
    channel_id TEXT,
    title TEXT NOT NULL,
    html TEXT NOT NULL,
    height INTEGER,
    version INTEGER NOT NULL DEFAULT 1,
    share_token TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS pending_asks (
    session_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    ask TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    reminded INTEGER NOT NULL DEFAULT 0,
    answered INTEGER NOT NULL DEFAULT 0,
    answered_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS tock_run_context (
    session_id TEXT PRIMARY KEY,
    last_user_query TEXT NOT NULL DEFAULT '',
    last_visual_context TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS tock_chat_streams (
    session_id TEXT PRIMARY KEY,
    stream_id TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    floor INTEGER NOT NULL DEFAULT 0,
    sent_entry TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_chat_events (
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, seq)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS tock_turn_steps (
    session TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    steps_json TEXT NOT NULL,
    PRIMARY KEY (session, turn_id)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id TEXT PRIMARY KEY,
    client_name TEXT NOT NULL,
    redirect_uris_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    owner TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    scope TEXT NOT NULL,
    label TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    owner TEXT NOT NULL,
    scope TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_artifacts (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    format TEXT NOT NULL,
    channel_id TEXT,
    refresh_policy TEXT NOT NULL DEFAULT 'on-visit',
    published_version INTEGER NOT NULL DEFAULT 0,
    active_draft_id TEXT,
    theme_json TEXT NOT NULL,
    manifest_json TEXT NOT NULL,
    provenance_json TEXT NOT NULL DEFAULT '{}',
    last_refreshed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tock_artifact_versions (
    artifact_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    manifest_json TEXT NOT NULL,
    theme_json TEXT NOT NULL,
    html TEXT NOT NULL,
    provenance_json TEXT NOT NULL DEFAULT '{}',
    manifest_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (artifact_id, version)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS tock_catalog_sources (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    etag TEXT,
    cached_json TEXT,
    fetched_at INTEGER,
    last_error TEXT,
    commit_sha TEXT,
    auto_sync INTEGER NOT NULL DEFAULT 0,
    warning_count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS tock_plugins (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '0.0.0',
    source_id TEXT,
    repo_url TEXT NOT NULL,
    commit_sha TEXT,
    manifest_json TEXT NOT NULL DEFAULT '{}',
    files_json TEXT NOT NULL DEFAULT '{}',
    file_paths_json TEXT NOT NULL DEFAULT '[]',
    connectors_json TEXT NOT NULL DEFAULT '[]',
    skills_json TEXT NOT NULL DEFAULT '[]',
    commands_json TEXT NOT NULL DEFAULT '[]',
    agents_json TEXT NOT NULL DEFAULT '[]',
    hooks_json TEXT NOT NULL DEFAULT '[]',
    categories_json TEXT NOT NULL DEFAULT '[]',
    author TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    installed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  WORKSPACE_REVISIONS_STATEMENTS[0]!,
];

const INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_memory_items_active ON tock_memory_items(superseded_by, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_memory_items_channel ON tock_memory_items(channel_id, superseded_by, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_memory_items_topic ON tock_memory_items(topic, superseded_by)`,
  `CREATE INDEX IF NOT EXISTS idx_channel_mem_rev ON tock_channel_memory_revisions(channel_id, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_files_created ON tock_files(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_notif_queue_created ON tock_notification_queue(created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_notes_at ON tock_notes(at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_pipeline_runs_pipeline ON tock_pipeline_runs(pipeline_id, started_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_routine_runs_routine ON tock_routine_runs(routine_id, started_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_reported_at ON tock_reported_items(reported_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_surfaces_updated ON tock_surfaces(status, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_email_threads_received ON tock_email_threads(received_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_status ON tock_tasks(status, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_deliverables_updated ON tock_deliverables(updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_html_visuals_updated ON tock_html_visuals(updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_received ON tock_webhook_deliveries(received_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_webhook_errors_hook ON tock_webhook_errors(hook_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_webhooks_created ON tock_webhooks(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_tokens_owner_expires ON oauth_tokens(owner, expires_at DESC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_memory_failures_created ON tock_memory_failures(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_routine_runs_session ON tock_routine_runs(session_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_routine_runs_operation ON tock_routine_runs(operation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_html_visuals_share_token ON tock_html_visuals(share_token)`,
  `CREATE INDEX IF NOT EXISTS idx_artifacts_channel_updated ON tock_artifacts(channel_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_artifacts_updated ON tock_artifacts(updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_subagents_parent ON tock_subagents(parent_thread_id, launch_index ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_subagents_child ON tock_subagents(child_thread_id)`,
  `CREATE INDEX IF NOT EXISTS idx_subagents_conv ON tock_subagents(conversation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_threads_parent ON tock_threads(parent_thread_id)`,
  `CREATE INDEX IF NOT EXISTS idx_plugins_updated ON tock_plugins(updated_at DESC)`,
  WORKSPACE_REVISIONS_STATEMENTS[1]!,
];

const PLUGIN_PARITY_COLUMNS: readonly (readonly [table: string, column: string, definition: string])[] = [
  ["tock_catalog_sources", "commit_sha", "TEXT"],
  ["tock_catalog_sources", "auto_sync", "INTEGER NOT NULL DEFAULT 0"],
  ["tock_catalog_sources", "warning_count", "INTEGER NOT NULL DEFAULT 0"],
  ["tock_plugins", "file_paths_json", "TEXT NOT NULL DEFAULT '[]'"],
  ["tock_plugins", "commands_json", "TEXT NOT NULL DEFAULT '[]'"],
  ["tock_plugins", "agents_json", "TEXT NOT NULL DEFAULT '[]'"],
  ["tock_plugins", "hooks_json", "TEXT NOT NULL DEFAULT '[]'"],
  ["tock_plugins", "categories_json", "TEXT NOT NULL DEFAULT '[]'"],
  ["tock_plugins", "author", "TEXT"],
];

const ROUTINE_METADATA_COLUMNS: readonly (readonly [table: string, column: string, definition: string])[] = [
  ["tock_routines", "description", "TEXT"],
  ["tock_routines", "trigger_kind", "TEXT"],
];

const ADDITIVE_COLUMNS: readonly (readonly [table: string, column: string, definition: string])[] = [
  ["tock_memory_items", "keywords", "TEXT NOT NULL DEFAULT ''"],
  ["tock_memory_items", "embedding", "BLOB"],
  ["tock_mcp_servers", "last_failure_kind", "TEXT"],
  ["tock_mcp_servers", "allow_tools_json", "TEXT"],
  ["tock_mcp_servers", "deny_tools_json", "TEXT"],
  ["tock_routine_runs", "session_id", "TEXT"],
  ["tock_routine_runs", "operation_id", "TEXT"],
  ["tock_routines", "auto_delete_on_match", "INTEGER NOT NULL DEFAULT 0"],
  ["tock_routines", "surface_id", "TEXT"],
  ["tock_html_visuals", "share_token", "TEXT"],
  ["tock_files", "extracted_json", "TEXT"],
  ["pending_asks", "reminded", "INTEGER NOT NULL DEFAULT 0"],
  ["pending_asks", "answered", "INTEGER NOT NULL DEFAULT 0"],
  ["pending_asks", "answered_at", "INTEGER"],
  ["tock_threads", "parent_thread_id", "TEXT"],
  ["tock_threads", "thread_kind", "TEXT NOT NULL DEFAULT 'channel'"],
  ["tock_subagents", "parent_thread_id", "TEXT NOT NULL DEFAULT ''"],
  ["tock_subagents", "child_thread_id", "TEXT NOT NULL DEFAULT ''"],
  ["tock_subagents", "call_id", "TEXT NOT NULL DEFAULT ''"],
  ["tock_subagents", "title", "TEXT NOT NULL DEFAULT ''"],
  ["tock_subagents", "prompt", "TEXT NOT NULL DEFAULT ''"],
  ["tock_subagents", "launch_index", "INTEGER NOT NULL DEFAULT 0"],
  ["tock_subagents", "hue", "TEXT NOT NULL DEFAULT '#A78BFA'"],
  ["tock_subagents", "model", "TEXT"],
  ["tock_subagents", "thinking_level", "TEXT"],
  ["tock_subagents", "status", "TEXT NOT NULL DEFAULT 'running'"],
  ["tock_subagents", "progress", "TEXT"],
  ["tock_subagents", "result", "TEXT"],
  ["tock_subagents", "ended_at", "INTEGER"],
  ["tock_subagents", "updated_at", "INTEGER NOT NULL DEFAULT 0"],
  ...PLUGIN_PARITY_COLUMNS,
  ...ROUTINE_METADATA_COLUMNS,
];

function applyColumnList(
  sql: SqlStorage,
  entries: readonly (readonly [table: string, column: string, definition: string])[],
): boolean {
  const columnsByTable = new Map<string, Set<string>>();
  let addedMemoryKeywords = false;

  for (const [table, column, definition] of entries) {
    let cols = columnsByTable.get(table);
    if (!cols) {
      cols = new Set(
        sql
          .exec<{ name: string }>(`PRAGMA table_info(${table})`)
          .toArray()
          .map((row) => row.name),
      );
      columnsByTable.set(table, cols);
    }
    if (cols.has(column)) continue;
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    cols.add(column);
    if (table === "tock_memory_items" && column === "keywords") {
      addedMemoryKeywords = true;
    }
  }
  return addedMemoryKeywords;
}

function applyAdditiveColumns(sql: SqlStorage): void {
  const addedMemoryKeywords = applyColumnList(sql, ADDITIVE_COLUMNS);

  if (addedMemoryKeywords) {
    sql.exec(`DROP TABLE IF EXISTS tock_memory_fts`);
    sql.exec(
      `CREATE VIRTUAL TABLE tock_memory_fts USING fts5(
        id UNINDEXED,
        content,
        keywords,
        tokenize='porter unicode61'
      )`,
    );
    sql.exec(
      `INSERT INTO tock_memory_fts (id, content, keywords)
       SELECT id, content, keywords FROM tock_memory_items WHERE superseded_by IS NULL`,
    );
  }
}

const LEGACY_DROP_TABLES: readonly string[] = [
  "pi_journal_ring",
  "pi_checkpoint",
  "pi_checkpoint_part",
  "pi_meta",
  "pi_conversations",
  "pi_entries",
  "pi_conv_state",
  "tock_transcript_fts",
  "tock_dev_plugins",
  "tock_events",
  "tock_open_items",
  "tock_mcp_event_watches",
];

const RESET_DATA_TABLES: readonly string[] = [
  "tock_threads",
  "tock_chat_streams",
  "tock_chat_events",
  "tock_turn_steps",
  "tock_run_context",
  "pending_asks",
  "tock_memory_core",
  "tock_memory_revisions",
  "tock_memory_items",
  "tock_memory_failures",
  "tock_memory_fts",
  "tock_channel_memory",
  "tock_channel_memory_revisions",
  "tock_workspace_files",
  "tock_workspace_folders",
  "tock_workspace_revisions",
  "tock_routines",
  "tock_routine_runs",
  "tock_pipelines",
  "tock_pipeline_runs",
  "tock_tasks",
  "tock_deliverables",
  "tock_surfaces",
  "tock_html_visuals",
  "tock_artifacts",
  "tock_artifact_versions",
  "tock_notes",
  "tock_files",
  "tock_files_fts",
  "tock_reported_items",
  "tock_notification_queue",
  "tock_email_threads",
  "tock_subagents",
  "tock_skills",
  "tock_webhooks",
  "tock_webhook_deliveries",
  "tock_webhook_errors",
  "tock_mcp_servers",
  "tock_mcp_tools",
  "tock_mcp_tools_fts",
  "tock_catalog_sources",
  "tock_plugins",
];

const AGENT_JOB_TABLES: readonly string[] = [
  "cf_agents_jobs",
  "cf_agents_schedules",
];

function resetLegacyState(sql: SqlStorage, now: number): void {
  for (const table of LEGACY_DROP_TABLES) {
    sql.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  const existingAgentTables = new Set(
    sql
      .exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('cf_agents_jobs', 'cf_agents_schedules')`,
      )
      .toArray()
      .map((row) => row.name),
  );
  for (const table of AGENT_JOB_TABLES) {
    if (existingAgentTables.has(table)) {
      sql.exec(`DELETE FROM ${table}`);
    }
  }
  for (const table of RESET_DATA_TABLES) {
    sql.exec(`DELETE FROM ${table}`);
  }
  sql.exec(
    `UPDATE tock_settings
     SET model = NULL,
         background_model = NULL,
         memory_paused = 0,
         proactive_heartbeat = 0,
         updated_at = ?
     WHERE id = 1`,
    now,
  );
}

function seedComposioSource(sql: SqlStorage): void {
  const composioSeeded = sql
    .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = 'composio_source_seeded'`)
    .toArray()[0]?.value;
  if (composioSeeded === "1") return;
  sql.exec(
    `INSERT OR IGNORE INTO tock_catalog_sources (id, kind, label, url, enabled) VALUES (?, ?, ?, ?, 1)`,
    "default:composio-toolkits",
    "composio-toolkits",
    "Composio Toolkits",
    "https://backend.composio.dev/api/v3.1/toolkits",
  );
  sql.exec(
    `INSERT INTO tock_meta (key, value) VALUES ('composio_source_seeded', '1')
     ON CONFLICT(key) DO UPDATE SET value = '1'`,
  );
}

export function ensureSchema(sql: SqlStorage, defaultTimezone = "UTC"): void {
  sql.exec(`CREATE TABLE IF NOT EXISTS tock_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const rows = sql
    .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = 'schema_version'`)
    .toArray();
  const previousVersion = rows[0]?.value;
  if (previousVersion === SCHEMA_VERSION) {
    applyColumnList(sql, PLUGIN_PARITY_COLUMNS);
    applyColumnList(sql, ROUTINE_METADATA_COLUMNS);
    seedComposioSource(sql);
    return;
  }

  const hasLegacyJournal =
    sql
      .exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pi_journal_ring'`,
      )
      .toArray().length > 0;
  const needsLegacyReset = hasLegacyJournal || previousVersion === "3";

  for (const stmt of V1_STATEMENTS) {
    sql.exec(stmt);
  }
  applyAdditiveColumns(sql);
  for (const stmt of INDEX_STATEMENTS) {
    sql.exec(stmt);
  }

  const now = Date.now();
  if (needsLegacyReset) {
    resetLegacyState(sql, now);
    sql.exec(`DELETE FROM tock_meta WHERE key IN ('catalog_sources_seeded', 'composio_source_seeded')`);
  }

  sql.exec(
    `INSERT OR IGNORE INTO tock_settings (id, max_subagents, timezone, updated_at) VALUES (1, 3, ?, ?)`,
    defaultTimezone,
    now,
  );
  sql.exec(
    `INSERT OR IGNORE INTO tock_memory_core (id, content, version, updated_at) VALUES (1, '', 1, ?)`,
    now,
  );
  const seeded = sql
    .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = 'catalog_sources_seeded'`)
    .toArray()[0]?.value;
  if (seeded !== "1") {
    const defaults: readonly (readonly [string, string, string, string])[] = [
      ["default:mcp-registry", "mcp-registry", "Official MCP Registry", "https://registry.modelcontextprotocol.io/v0/servers"],
      ["default:anthropic-plugins", "github-marketplace", "Anthropic Knowledge Work Plugins", "https://github.com/anthropics/knowledge-work-plugins"],
      ["default:anthropic-skills", "github-skills", "Anthropic Skills", "https://github.com/anthropics/skills"],
    ];
    for (const [id, kind, label, url] of defaults) {
      sql.exec(
        `INSERT OR IGNORE INTO tock_catalog_sources (id, kind, label, url, enabled) VALUES (?, ?, ?, ?, 1)`,
        id,
        kind,
        label,
        url,
      );
    }
    sql.exec(
      `INSERT INTO tock_meta (key, value) VALUES ('catalog_sources_seeded', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`,
    );
  }
  seedComposioSource(sql);
  sql.exec(
    `INSERT INTO tock_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    SCHEMA_VERSION,
  );
}
