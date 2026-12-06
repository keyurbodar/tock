type Migration = (sql: SqlStorage, defaultTimezone: string) => void;

function addColumnIfMissing(
  sql: SqlStorage,
  table: string,
  column: string,
  definition: string,
): void {
  const exists = sql
    .exec<{ name: string }>(`PRAGMA table_info(${table})`)
    .toArray()
    .some((c) => c.name === column);
  if (!exists) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

const MIGRATIONS: readonly Migration[] = [
  (sql, defaultTimezone) => {
    const statements = [
      `CREATE TABLE IF NOT EXISTS tock_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        dev_mode INTEGER NOT NULL DEFAULT 0,
        max_subagents INTEGER NOT NULL DEFAULT 3,
        model TEXT,
        background_model TEXT,
        fallback_model TEXT,
        timezone TEXT NOT NULL DEFAULT 'UTC',
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_memory_core (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        content TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_memory_items (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        source_session_id TEXT,
        superseded_by TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE VIRTUAL TABLE IF NOT EXISTS tock_memory_fts USING fts5(
        id UNINDEXED,
        content,
        tokenize='porter unicode61'
      )`,
      `CREATE TABLE IF NOT EXISTS tock_open_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        context TEXT NOT NULL DEFAULT '',
        session_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        due_at INTEGER,
        updated_at INTEGER NOT NULL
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
        schedule TEXT NOT NULL,
        schedule_type TEXT NOT NULL,
        prompt TEXT NOT NULL,
        check_script TEXT,
        quiet_if_unchanged INTEGER NOT NULL DEFAULT 1,
        last_hash TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        scheduler_job_id TEXT,
        last_run_at INTEGER,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        url TEXT NOT NULL,
        headers_json TEXT NOT NULL DEFAULT '{}',
        auth_mode TEXT NOT NULL DEFAULT 'headers',
        manager_server_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_dev_plugins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        schema_json TEXT NOT NULL DEFAULT '{}',
        ts_source TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_files (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        storage_kind TEXT NOT NULL,
        r2_key TEXT,
        blob_data BLOB,
        session_id TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_skills (
        name TEXT PRIMARY KEY,
        description TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'manual',
        commit_sha TEXT,
        body_md TEXT NOT NULL,
        files_json TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_push_subs (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_subagents (
        task_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        started_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tock_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT,
        event TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_memory_items_active ON tock_memory_items(superseded_by, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_open_items_status ON tock_open_items(status, updated_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_files_created ON tock_files(created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_events_session_seq ON tock_events(session_id, seq)`,
    ];
    for (const stmt of statements) {
      sql.exec(stmt);
    }
    const now = Date.now();
    sql.exec(
      `INSERT OR IGNORE INTO tock_settings (id, dev_mode, max_subagents, timezone, updated_at) VALUES (1, 0, 3, ?, ?)`,
      defaultTimezone,
      now,
    );
    sql.exec(
      `INSERT OR IGNORE INTO tock_memory_core (id, content, version, updated_at) VALUES (1, '', 1, ?)`,
      now,
    );
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_secrets", "origin", "TEXT NOT NULL DEFAULT ''");
    addColumnIfMissing(sql, "tock_mcp_servers", "manager_server_id", "TEXT");
    sql.exec(
      `UPDATE OR IGNORE tock_secrets
       SET name = 'llm:' || substr(description, 1, length(description) - length(' API key'))
       WHERE scopes = 'llm' AND name NOT LIKE 'llm:%' AND description LIKE '% API key'`,
    );
  },
  (sql) => {
    sql.exec(
      `CREATE TABLE IF NOT EXISTS tock_memory_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version INTEGER NOT NULL,
        source TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
    sql.exec(
      `INSERT INTO tock_memory_revisions (version, source, content, created_at)
       SELECT version, 'migration', content, updated_at
       FROM tock_memory_core
       WHERE id = 1 AND length(trim(content)) > 0`,
    );
    sql.exec(`DROP TABLE IF EXISTS tock_memory_fts`);
    sql.exec(
      `CREATE VIRTUAL TABLE tock_memory_fts USING fts5 (
        id UNINDEXED,
        content,
        tokenize = 'porter unicode61'
      )`,
    );
    sql.exec(
      `INSERT INTO tock_memory_fts (id, content)
       SELECT id, content FROM tock_memory_items WHERE superseded_by IS NULL`,
    );
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_push_subs", "label", "TEXT NOT NULL DEFAULT ''");
    addColumnIfMissing(sql, "tock_push_subs", "last_seen_at", "INTEGER");
    addColumnIfMissing(sql, "tock_push_subs", "last_delivered_at", "INTEGER");
    addColumnIfMissing(sql, "tock_push_subs", "failed_at", "INTEGER");
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_mcp_servers", "tool_count", "INTEGER");
    addColumnIfMissing(sql, "tock_mcp_servers", "checked_at", "INTEGER");
    addColumnIfMissing(sql, "tock_mcp_servers", "last_error", "TEXT");
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_settings", "proactive_heartbeat", "INTEGER NOT NULL DEFAULT 0");
    addColumnIfMissing(sql, "tock_settings", "quiet_hours_start", "TEXT");
    addColumnIfMissing(sql, "tock_settings", "quiet_hours_end", "TEXT");
    addColumnIfMissing(sql, "tock_settings", "morning_brief_time", "TEXT DEFAULT '08:00'");
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_notification_queue (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
      urgency TEXT NOT NULL DEFAULT 'normal', created_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_notif_queue_created ON tock_notification_queue(created_at ASC)`);
  },
  (sql) => {
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_threads (
      id TEXT PRIMARY KEY,
      session TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    ) STRICT`);
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_threads", "title", "TEXT");
    for (const flag of ["pinned", "archived", "unread", "deleted"]) {
      addColumnIfMissing(sql, "tock_threads", flag, "INTEGER NOT NULL DEFAULT 0");
    }
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_threads", "folder", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "snoozed_until", "INTEGER");
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_threads", "icon", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "tone", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "title_source", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "read_at", "INTEGER NOT NULL DEFAULT 0");
    addColumnIfMissing(sql, "tock_threads", "reply_at", "INTEGER NOT NULL DEFAULT 0");
    sql.exec("UPDATE tock_threads SET title_source = 'user' WHERE title IS NOT NULL AND title_source IS NULL");
  },
  // The notification centre's notes, on the server so every browser shares one list and read state.
  (sql) => {
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_notes (
      id TEXT PRIMARY KEY,
      chat TEXT,
      tone TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      at INTEGER NOT NULL,
      read INTEGER NOT NULL DEFAULT 0
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_notes_at ON tock_notes(at DESC)`);
  },
  // t3code's settle lifecycle (settledAt, unsettledAt) and the list summary kept at write time, so session.list never
  // reads a transcript. summary_at stays null on older chats until the list fills their summary once.
  (sql) => {
    addColumnIfMissing(sql, "tock_threads", "settled_at", "INTEGER");
    addColumnIfMissing(sql, "tock_threads", "unsettled_at", "INTEGER");
    addColumnIfMissing(sql, "tock_threads", "summary_title", "TEXT NOT NULL DEFAULT ''");
    addColumnIfMissing(sql, "tock_threads", "preview", "TEXT NOT NULL DEFAULT ''");
    addColumnIfMissing(sql, "tock_threads", "message_count", "INTEGER NOT NULL DEFAULT 0");
    addColumnIfMissing(sql, "tock_threads", "updated_at", "INTEGER");
    addColumnIfMissing(sql, "tock_threads", "mine", "INTEGER NOT NULL DEFAULT 0");
    addColumnIfMissing(sql, "tock_threads", "summary_at", "INTEGER");
    sql.exec("UPDATE tock_threads SET settled_at = MAX(reply_at, created_at) WHERE archived = 1 AND settled_at IS NULL");
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_mcp_servers", "last_failure_kind", "TEXT");
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_mcp_event_watches (
      id TEXT PRIMARY KEY,
      server_name TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      args_json TEXT,
      cursor TEXT,
      note TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0
    )`);
    addColumnIfMissing(sql, "tock_threads", "brief", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "model", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "thinking_level", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "allowed_mcp_json", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "allowed_skills_json", "TEXT");
    addColumnIfMissing(sql, "tock_threads", "email_alias", "TEXT");
    addColumnIfMissing(sql, "tock_memory_items", "channel_id", "TEXT");
    addColumnIfMissing(sql, "tock_open_items", "channel_id", "TEXT");
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_memory_items_channel ON tock_memory_items(channel_id, superseded_by, created_at DESC)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_open_items_channel ON tock_open_items(channel_id, status, updated_at DESC)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_channel_memory (
      channel_id TEXT PRIMARY KEY,
      content TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_channel_memory_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      source TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_channel_mem_rev ON tock_channel_memory_revisions(channel_id, id DESC)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_pipelines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      cron TEXT,
      scheduler_job_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_pipeline_runs (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT NOT NULL,
      status TEXT NOT NULL,
      current_step INTEGER NOT NULL DEFAULT 0,
      steps_json TEXT NOT NULL,
      input_text TEXT NOT NULL DEFAULT '',
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      error TEXT
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_pipeline_runs_pipeline ON tock_pipeline_runs(pipeline_id, started_at DESC)`);
    addColumnIfMissing(sql, "tock_routines", "channel_id", "TEXT");
    addColumnIfMissing(sql, "tock_routines", "watch_kind", "TEXT");
    addColumnIfMissing(sql, "tock_routines", "watch_target", "TEXT");
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_routine_runs (
      id TEXT PRIMARY KEY,
      routine_id TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      changed INTEGER NOT NULL DEFAULT 0,
      woke_model INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      summary TEXT
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_routine_runs_routine ON tock_routine_runs(routine_id, started_at DESC)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_workspace_files (
      path TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      size INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    addColumnIfMissing(sql, "tock_skills", "channels_json", "TEXT");
  },
  (sql) => {
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_reported_items (
      key TEXT PRIMARY KEY,
      channel_id TEXT,
      summary TEXT NOT NULL DEFAULT '',
      reported_at INTEGER NOT NULL,
      expires_at INTEGER
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_reported_at ON tock_reported_items(reported_at DESC)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_surfaces (
      id TEXT PRIMARY KEY,
      channel_id TEXT,
      title TEXT NOT NULL,
      spec_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_surfaces_updated ON tock_surfaces(status, updated_at DESC)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_email_threads (
      id TEXT PRIMARY KEY,
      channel_id TEXT,
      message_id TEXT,
      from_addr TEXT NOT NULL,
      to_addr TEXT NOT NULL,
      subject TEXT NOT NULL,
      received_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_email_threads_received ON tock_email_threads(received_at DESC)`);
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_settings", "memory_paused", "INTEGER NOT NULL DEFAULT 0");
    addColumnIfMissing(sql, "tock_memory_items", "topic", "TEXT NOT NULL DEFAULT 'other'");
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_memory_items_topic ON tock_memory_items(topic, superseded_by)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_tasks (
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
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_tasks_status ON tock_tasks(status, updated_at DESC)`);
    sql.exec(
      `INSERT OR IGNORE INTO tock_tasks (id, title, description, status, channel_id, source, summary, due_at, created_at, updated_at, completed_at)
       SELECT id, title, context, CASE WHEN status = 'resolved' THEN 'completed' ELSE 'to_do' END, channel_id, 'migration', '', due_at, updated_at, updated_at, CASE WHEN status = 'resolved' THEN updated_at ELSE NULL END
       FROM tock_open_items`,
    );
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_deliverables (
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
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_deliverables_updated ON tock_deliverables(updated_at DESC)`);
  },
  (sql) => {
    sql.exec(`DROP TABLE IF EXISTS tock_pending_actions`);
    sql.exec(`UPDATE tock_tasks SET status = 'working' WHERE status = 'awaiting_approval'`);
  },
  (sql) => {
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_html_visuals (
      id TEXT PRIMARY KEY,
      channel_id TEXT,
      title TEXT NOT NULL,
      html TEXT NOT NULL,
      height INTEGER,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_html_visuals_updated ON tock_html_visuals(updated_at DESC)`);
  },
  (sql) => {
    addColumnIfMissing(sql, "tock_mcp_servers", "allow_tools_json", "TEXT");
    addColumnIfMissing(sql, "tock_mcp_servers", "deny_tools_json", "TEXT");
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_mcp_tools (
      server_name TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      input_schema_json TEXT NOT NULL DEFAULT '{}',
      read_only INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (server_name, tool_name)
    )`);
    sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS tock_mcp_tools_fts USING fts5(
      server_name UNINDEXED,
      tool_name,
      description,
      tokenize='porter unicode61'
    )`);
    addColumnIfMissing(sql, "tock_routines", "auto_delete_on_match", "INTEGER NOT NULL DEFAULT 0");
    addColumnIfMissing(sql, "tock_mcp_event_watches", "poll_interval_s", "INTEGER NOT NULL DEFAULT 300");
    addColumnIfMissing(sql, "tock_mcp_event_watches", "next_poll_at", "INTEGER NOT NULL DEFAULT 0");
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_webhook_deliveries (
      hook_id TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      received_at INTEGER NOT NULL,
      PRIMARY KEY (hook_id, delivery_id)
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_received ON tock_webhook_deliveries(received_at ASC)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS tock_webhook_errors (
      id TEXT PRIMARY KEY,
      hook_id TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      filter_script TEXT,
      error TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_webhook_errors_hook ON tock_webhook_errors(hook_id, created_at DESC)`);
  },
];

export function ensureSchema(sql: SqlStorage, defaultTimezone = "UTC"): void {
  sql.exec(`CREATE TABLE IF NOT EXISTS tock_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const rows = sql
    .exec<{ value: string }>(`SELECT value FROM tock_meta WHERE key = 'schema_version'`)
    .toArray();
  const current = rows[0] ? Number(rows[0].value) : 0;
  if (current >= MIGRATIONS.length) return;
  for (let i = current; i < MIGRATIONS.length; i++) {
    MIGRATIONS[i]!(sql, defaultTimezone);
    sql.exec(
      `INSERT INTO tock_meta (key, value) VALUES ('schema_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      String(i + 1),
    );
  }
}
