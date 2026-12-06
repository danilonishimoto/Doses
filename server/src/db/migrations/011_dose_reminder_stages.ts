import Database from 'better-sqlite3';
import { Migration } from '../migrator.js';

export const migration: Migration = {
  version: '011',
  name: 'dose_reminder_stages',
  disableForeignKeysDuringMigration: true,
  up: (db: Database.Database) => {
    // 1. Adiciona controle de estágio de lembrete (0 = inicial, 1..4 = reforços +5/+15/+30/+60min, 5 = concluído)
    // e próximo horário elegível em UTC (next_reminder_at_utc) na tabela dose_occurrences.
    const cols = db.prepare(`PRAGMA table_info(dose_occurrences)`).all() as { name: string }[];
    const colNames = new Set(cols.map((c) => c.name));

    if (!colNames.has('reminder_stage')) {
      db.exec(`
        ALTER TABLE dose_occurrences
        ADD COLUMN reminder_stage INTEGER NOT NULL DEFAULT 0;
      `);
    }

    if (!colNames.has('next_reminder_at_utc')) {
      db.exec(`
        ALTER TABLE dose_occurrences
        ADD COLUMN next_reminder_at_utc INTEGER;
      `);
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_occurrences_reminder_search
      ON dose_occurrences(status, reminder_stage, next_reminder_at_utc);
    `);

    // 2. Evolui dose_occurrence_dispatches para rastrear envios por estágio (reminder_stage),
    // garantindo idempotência por dispositivo em cada lembrete sem colidir com envios anteriores.
    const dispatchCols = db.prepare(`PRAGMA table_info(dose_occurrence_dispatches)`).all() as { name: string }[];
    const dispatchColNames = new Set(dispatchCols.map((c) => c.name));

    if (!dispatchColNames.has('reminder_stage')) {
      db.exec(`
        CREATE TABLE dose_occurrence_dispatches_v2 (
            id TEXT PRIMARY KEY,
            occurrence_id TEXT NOT NULL,
            subscription_id TEXT NOT NULL,
            account_id TEXT NOT NULL,
            device_name TEXT NOT NULL DEFAULT '',
            reminder_stage INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL CHECK(status IN ('SENT', 'FAILED')),
            status_code INTEGER,
            error_message TEXT,
            attempt_count INTEGER NOT NULL DEFAULT 1,
            sent_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (occurrence_id) REFERENCES dose_occurrences(id) ON DELETE CASCADE,
            FOREIGN KEY (subscription_id) REFERENCES push_subscriptions(id) ON DELETE CASCADE,
            UNIQUE (occurrence_id, subscription_id, reminder_stage)
        );

        INSERT INTO dose_occurrence_dispatches_v2 (
            id, occurrence_id, subscription_id, account_id, device_name,
            reminder_stage, status, status_code, error_message, attempt_count,
            sent_at, created_at, updated_at
        )
        SELECT
            id, occurrence_id, subscription_id, account_id, device_name,
            0, status, status_code, error_message, attempt_count,
            sent_at, created_at, updated_at
        FROM dose_occurrence_dispatches;

        DROP TABLE dose_occurrence_dispatches;
        ALTER TABLE dose_occurrence_dispatches_v2 RENAME TO dose_occurrence_dispatches;

        CREATE INDEX IF NOT EXISTS idx_occurrence_dispatches_lookup
        ON dose_occurrence_dispatches(occurrence_id, subscription_id, reminder_stage, status);
      `);
    }
  },
};
