/** The one conversation schema version; a store at any other version is refused. */
export const CONVERSATION_SCHEMA_VERSION = 1;

const SCHEMA = [
  `CREATE TABLE pi_meta (
    singleton      INTEGER PRIMARY KEY CHECK (singleton = 1),
    next_id        INTEGER NOT NULL,
    next_seq       INTEGER NOT NULL,
    schema_version INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE pi_conversations (
    id                 INTEGER PRIMARY KEY,
    owner_task         INTEGER,
    owner_conversation INTEGER,
    record             BLOB NOT NULL
  ) STRICT`,
  `CREATE INDEX idx_pi_conversations_owner_conv ON pi_conversations(owner_conversation, id) WHERE owner_conversation IS NOT NULL`,
  `CREATE TABLE pi_entries (
    conversation_id INTEGER NOT NULL,
    id              INTEGER NOT NULL,
    commit_seq      INTEGER NOT NULL,
    head            INTEGER,
    record          BLOB NOT NULL,
    PRIMARY KEY (conversation_id, id)
  ) WITHOUT ROWID, STRICT`,
  `CREATE INDEX idx_pi_entries_head ON pi_entries(conversation_id, id DESC) WHERE head IS NOT NULL`,
  `CREATE TABLE pi_conv_state (
    conversation_id INTEGER PRIMARY KEY,
    active          INTEGER NOT NULL,
    state           BLOB NOT NULL
  ) WITHOUT ROWID, STRICT`,
  `CREATE INDEX idx_pi_conv_state_active ON pi_conv_state(conversation_id) WHERE active = 1`,
  `CREATE VIRTUAL TABLE tock_transcript_fts USING fts5(
    conversation_id UNINDEXED,
    entry_id UNINDEXED,
    text,
    timestamp UNINDEXED,
    tokenize='porter unicode61'
  )`,
];

/** The meta row, or undefined on a store with no schema yet (reading sqlite_master would bill every table row). */
export function readConversationMeta(
  sql: SqlStorage,
): { next_id: number; next_seq: number; schema_version: number } | undefined {
  try {
    return sql
      .exec<{ next_id: number; next_seq: number; schema_version: number }>(
        "SELECT next_id, next_seq, schema_version FROM pi_meta WHERE singleton = 1",
      )
      .toArray()[0];
  } catch (error) {
    if (error instanceof Error && error.message.includes("no such table")) return undefined;
    throw error;
  }
}

/** Creates every conversation table and index; run once, inside a transaction, on a store with none. */
export function createConversationSchema(sql: SqlStorage, nextId: number, nextSeq: number): void {
  for (const statement of SCHEMA) sql.exec(statement);
  sql.exec(
    "INSERT INTO pi_meta (singleton, next_id, next_seq, schema_version) VALUES (1, ?, ?, ?)",
    nextId,
    nextSeq,
    CONVERSATION_SCHEMA_VERSION,
  );
}
