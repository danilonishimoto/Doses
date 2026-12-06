import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { runVersionedMigrations } from '../db/migrator.js';
import { PushDispatcherService } from './pushDispatcherService.js';
import { OccurrenceService } from './occurrenceService.js';

const MIN_MS = 60_000;

function createFileTestDb(): { db: Database.Database; dbPath: string } {
  if (!fs.existsSync('./data')) {
    fs.mkdirSync('./data', { recursive: true });
  }
  const dbPath = `./data/test_reminders_${Date.now()}_${Math.random().toString(36).slice(2)}.db`;
  const db = new Database(dbPath, { timeout: 10000 });
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 10000');
  runVersionedMigrations(db);
  return { db, dbPath };
}

function createMockWebPush() {
  const calls: { endpoint: string; payload: any; options: any }[] = [];
  let shouldFailForEndpoint: ((endpoint: string) => boolean) | null = null;

  return {
    calls,
    reset() {
      calls.length = 0;
      shouldFailForEndpoint = null;
    },
    setFailurePredicate(fn: ((endpoint: string) => boolean) | null) {
      shouldFailForEndpoint = fn;
    },
    client: {
      sendNotification: async (sub: any, payloadStr: string, options: any) => {
        if (shouldFailForEndpoint && shouldFailForEndpoint(sub.endpoint)) {
          const err: any = new Error('Simulated 503');
          err.statusCode = 503;
          throw err;
        }
        calls.push({
          endpoint: sub.endpoint,
          payload: JSON.parse(payloadStr),
          options,
        });
        return { statusCode: 201 };
      },
    } as any,
  };
}

function seedBaseEntities(db: Database.Database) {
  const accountId = 'acc_rem_test';
  const profileId = 'prof_rem_human';
  const profilePetId = 'prof_rem_pet';
  const medId1 = 'med_rem_1';
  const medId2 = 'med_rem_2';
  const timeId1 = 'time_rem_1';
  const timeId2 = 'time_rem_2';

  db.prepare(`
    INSERT INTO accounts (id, username, password_hash, salt)
    VALUES (?, 'user_rem', 'hash', 'salt_rem')
  `).run(accountId);

  db.prepare(`
    INSERT INTO profiles (id, account_id, name, avatar, is_main_profile)
    VALUES (?, ?, 'Maria', 'avatar-senior', 1), (?, ?, 'Rex', 'avatar-pet', 0)
  `).run(profileId, accountId, profilePetId, accountId);

  db.prepare(`
    INSERT INTO medications (id, profile_id, account_id, name, dosage, recurrence)
    VALUES
      (?, ?, ?, 'Losartana', '50mg', 'DAILY'),
      (?, ?, ?, 'Vitamina D', '1000UI', 'DAILY')
  `).run(medId1, profileId, accountId, medId2, profilePetId, accountId);

  db.prepare(`
    INSERT INTO medication_times (id, medication_id, profile_id, account_id, time, version)
    VALUES
      (?, ?, ?, ?, '10:00', 1),
      (?, ?, ?, ?, '10:00', 1)
  `).run(timeId1, medId1, profileId, accountId, timeId2, medId2, profilePetId, accountId);

  db.prepare(`
    INSERT INTO push_subscriptions (id, account_id, endpoint, p256dh, auth, device_name, hide_medication_names, is_active)
    VALUES ('sub_rem_1', ?, 'https://push.test/device-1', 'p256', 'auth1', 'Celular Maria', 0, 1)
  `).run(accountId);

  return { accountId, profileId, profilePetId, medId1, medId2, timeId1, timeId2 };
}

function insertOccurrence(
  db: Database.Database,
  params: {
    id: string;
    timeId: string;
    profileId: string;
    accountId: string;
    scheduledAtUtc: number;
    scheduledDate?: string;
    scheduledTime?: string;
  }
) {
  db.prepare(`
    INSERT INTO dose_occurrences (
      id, medication_time_id, profile_id, account_id,
      scheduled_date, scheduled_time, timezone, scheduled_at_utc,
      schedule_version, temporal_version, status
    ) VALUES (?, ?, ?, ?, ?, ?, 'America/Sao_Paulo', ?, 1, 1, 'SCHEDULED')
  `).run(
    params.id,
    params.timeId,
    params.profileId,
    params.accountId,
    params.scheduledDate ?? '2026-12-06',
    params.scheduledTime ?? '10:00',
    params.scheduledAtUtc
  );
}

async function runReminderStageTests() {
  console.log('================================================================');
  console.log('  Suíte de Testes — Lembretes de Reforço (+5/+15/+30/+60 min)  ');
  console.log('================================================================\n');

  const { db, dbPath } = createFileTestDb();
  const mockPush = createMockWebPush();
  let passed = 0;

  try {
    const { accountId, profileId, profilePetId, timeId1, timeId2 } = seedBaseEntities(db);
    const dispatcher = new PushDispatcherService({ db, webpushClient: mockPush.client });
    const occurrenceService = new OccurrenceService(db);

    const baseUtc = Date.UTC(2026, 11, 6, 13, 0, 0); // 10:00 America/Sao_Paulo

    // -------------------------------------------------------------
    // Cenário 1: Dose confirmada antes do primeiro lembrete (+5 min)
    // -------------------------------------------------------------
    const occ1 = 'occ_scen_1';
    insertOccurrence(db, { id: occ1, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc });
    mockPush.reset();

    // 10:00 -> Notificação inicial
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc });
    assert.strictEqual(mockPush.calls.length, 1);

    // 10:02 -> Usuário confirma a dose
    const conf1 = occurrenceService.confirmOccurrence(accountId, profileId, occ1);
    assert.strictEqual(conf1.success, true);

    // Simula passagem do tempo: +5, +15, +30, +60 min -> nenhum lembrete adicional deve ser enviado
    for (const offset of [5, 15, 30, 60]) {
      await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + offset * MIN_MS });
    }
    assert.strictEqual(mockPush.calls.length, 1);
    console.log('✓ Cenário 1: Dose confirmada antes de +5min não gerou lembretes adicionais (total 1)');
    passed++;

    // -------------------------------------------------------------
    // Cenário 2: Dose confirmada após 5 minutos -> apenas 1º lembrete enviado
    // -------------------------------------------------------------
    const occ2 = 'occ_scen_2';
    insertOccurrence(db, { id: occ2, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc, scheduledDate: '2026-12-07' });
    mockPush.reset();

    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc }); // inicial
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 4 * MIN_MS }); // +4min (ainda não vence)
    assert.strictEqual(mockPush.calls.length, 1);

    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 5 * MIN_MS }); // +5min (1º lembrete)
    assert.strictEqual(mockPush.calls.length, 2);

    // Confirma às 10:06
    occurrenceService.confirmOccurrence(accountId, profileId, occ2);
    for (const offset of [15, 30, 60]) {
      await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + offset * MIN_MS });
    }
    assert.strictEqual(mockPush.calls.length, 2);
    console.log('✓ Cenário 2: Dose confirmada após 5min enviou inicial + 1º lembrete apenas (total 2)');
    passed++;

    // -------------------------------------------------------------
    // Cenário 3: Dose confirmada após 15 minutos -> 2 primeiros lembretes enviados
    // -------------------------------------------------------------
    const occ3 = 'occ_scen_3';
    insertOccurrence(db, { id: occ3, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc, scheduledDate: '2026-12-08' });
    mockPush.reset();

    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc }); // inicial
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 5 * MIN_MS }); // +5min
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 15 * MIN_MS }); // +15min
    assert.strictEqual(mockPush.calls.length, 3);

    occurrenceService.confirmOccurrence(accountId, profileId, occ3);
    for (const offset of [30, 60]) {
      await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + offset * MIN_MS });
    }
    assert.strictEqual(mockPush.calls.length, 3);
    console.log('✓ Cenário 3: Dose confirmada após 15min enviou inicial + 2 lembretes (total 3)');
    passed++;

    // -------------------------------------------------------------
    // Cenário 4: Dose confirmada após 30 minutos -> 3 primeiros lembretes enviados
    // -------------------------------------------------------------
    const occ4 = 'occ_scen_4';
    insertOccurrence(db, { id: occ4, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc, scheduledDate: '2026-12-09' });
    mockPush.reset();

    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc });
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 5 * MIN_MS });
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 15 * MIN_MS });
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 30 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 4);

    occurrenceService.confirmOccurrence(accountId, profileId, occ4);
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 60 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 4);
    console.log('✓ Cenário 4: Dose confirmada após 30min enviou inicial + 3 lembretes (total 4)');
    passed++;

    // -------------------------------------------------------------
    // Cenários 5 & 6: Dose não confirmada (todos os 4 lembretes) e confirmada após 60min
    // -------------------------------------------------------------
    const occ5 = 'occ_scen_5';
    insertOccurrence(db, { id: occ5, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc, scheduledDate: '2026-12-10' });
    mockPush.reset();

    for (const offset of [0, 5, 15, 30, 60]) {
      await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + offset * MIN_MS });
    }
    assert.strictEqual(mockPush.calls.length, 5); // 1 inicial + 4 lembretes

    // Ciclos posteriores (75min, 120min) não devem enviar mais nada
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 75 * MIN_MS });
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 120 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 5);

    // Cenário 6: confirmar após 60min também não gera nenhum envio posterior
    occurrenceService.confirmOccurrence(accountId, profileId, occ5);
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 180 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 5);
    console.log('✓ Cenários 5 & 6: Dose sem confirmação enviou 5 notificações (máx) e encerrou após 60min');
    passed++;

    // Finaliza occ5 para não interferir nos próximos testes
    db.prepare('DELETE FROM dose_confirmations').run();
    db.prepare('DELETE FROM dose_occurrences').run();

    // -------------------------------------------------------------
    // Cenário 7: Duas doses diferentes próximas ou simultâneas
    // -------------------------------------------------------------
    const occHuman = 'occ_simult_human';
    const occPet = 'occ_simult_pet';
    insertOccurrence(db, { id: occHuman, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc });
    insertOccurrence(db, { id: occPet, timeId: timeId2, profileId: profilePetId, accountId, scheduledAtUtc: baseUtc });
    mockPush.reset();

    // 10:00 -> ambas disparam inicial (2 pushes)
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc });
    assert.strictEqual(mockPush.calls.length, 2);

    // Confirma apenas a dose humana às 10:02; a do pet continua pendente
    occurrenceService.confirmOccurrence(accountId, profileId, occHuman);

    // +5, +15, +30, +60 -> apenas a do pet recebe os 4 lembretes (2 + 4 = 6)
    for (const offset of [5, 15, 30, 60]) {
      await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + offset * MIN_MS });
    }
    assert.strictEqual(mockPush.calls.length, 6);
    const petCalls = mockPush.calls.filter((c) => c.payload.data.occurrenceId === occPet);
    const humanCalls = mockPush.calls.filter((c) => c.payload.data.occurrenceId === occHuman);
    assert.strictEqual(humanCalls.length, 1);
    assert.strictEqual(petCalls.length, 5);
    console.log('✓ Cenário 7: Duas doses simultâneas mantiveram controle independente');
    passed++;

    db.prepare('DELETE FROM dose_confirmations').run();
    db.prepare('DELETE FROM dose_occurrences').run();

    // -------------------------------------------------------------
    // Cenário 8: Reinicialização do backend (persistência e ausência de duplicatas)
    // -------------------------------------------------------------
    const occRestart = 'occ_restart';
    insertOccurrence(db, { id: occRestart, timeId: timeId1, profileId, accountId, scheduledAtUtc: baseUtc });
    mockPush.reset();

    // Antes do restart: inicial (0m) e 1º lembrete (+5m) enviados
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc });
    await dispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 5 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 2);

    // Simula reinicialização criando nova instância do PushDispatcherService apontando para o mesmo SQLite em disco
    const restartedDispatcher = new PushDispatcherService({ db, webpushClient: mockPush.client });

    // Reprocessamento imediato em +6min não deve duplicar o lembrete de +5min
    await restartedDispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 6 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 2);

    // Em +15, +30, +60 os lembretes pendentes continuam normalmente sem perda nem duplicação
    await restartedDispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 15 * MIN_MS });
    await restartedDispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 30 * MIN_MS });
    await restartedDispatcher.dispatchEligibleOccurrences({ nowUtcMs: baseUtc + 60 * MIN_MS });
    assert.strictEqual(mockPush.calls.length, 5);
    console.log('✓ Cenário 8: Reinicialização do backend preservou estágio sem duplicatas nem perdas');
    passed++;

    console.log('\n================================================================');
    console.log(`  RESULTADO: ${passed} de 7 blocos (8 cenários) APROVADOS!       `);
    console.log('================================================================');
  } finally {
    db.close();
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
      if (fs.existsSync(dbPath + '-wal')) fs.unlinkSync(dbPath + '-wal');
      if (fs.existsSync(dbPath + '-shm')) fs.unlinkSync(dbPath + '-shm');
    } catch {}
  }
}

runReminderStageTests().catch((err) => {
  console.error('\n[FALHA NO TESTE DE LEMBRETES]:', err);
  process.exit(1);
});
