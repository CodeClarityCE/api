import type { Client } from "pg";
import { MigrationInterface, QueryRunner } from "typeorm";

import {
  type EncryptedSecret,
  loadSecretsCipher,
  type SecretsCipher,
} from "../../base_modules/secrets/secrets-cipher";

const CREDENTIAL_FIELDS = `ARRAY['api_key', 'access_token', 'refresh_token', 'api_token']`;

// The size of the old plain token columns, in characters.
const PLAIN_LENGTH = 100;

interface StoredValue<T> {
  table: "integration" | "ticket_integration_config";
  id: string;
  field: string;
  value: T;
}

// Every plain secret, with the row and field that hold it.
const PLAIN_VALUES = `
  SELECT 'integration' AS "table", id::text, 'access_token' AS field, access_token AS value
    FROM "integration"
  UNION ALL
  SELECT 'integration', id::text, 'refresh_token', refresh_token
    FROM "integration" WHERE refresh_token <> ''
  UNION ALL
  SELECT 'ticket_integration_config', c.id::text, f.field, c.config->>f.field
    FROM "ticket_integration_config" c CROSS JOIN unnest(${CREDENTIAL_FIELDS}) AS f(field)
    WHERE c.config->>f.field <> ''`;

// Every encrypted secret, in the same shape.
const SEALED_VALUES = `
  SELECT 'integration' AS "table", id::text, 'access_token' AS field, access_token_encrypted AS value
    FROM "integration"
  UNION ALL
  SELECT 'integration', id::text, 'refresh_token', refresh_token_encrypted
    FROM "integration" WHERE refresh_token_encrypted IS NOT NULL
  UNION ALL
  SELECT 'ticket_integration_config', c.id::text, s.key, s.value
    FROM "ticket_integration_config" c CROSS JOIN jsonb_each(c.secrets) AS s`;

// The same string the API and the downloader open each value with.
function context(at: StoredValue<unknown>): string {
  return `${at.table}.${at.field}:${at.id}`;
}

function loadKey(count: number, action: string): SecretsCipher {
  try {
    return loadSecretsCipher();
  } catch (error) {
    throw new Error(
      `${count} integration secrets must be ${action}, but ${(error as Error).message}. Nothing was changed. Give this job the API's key, then run it again.`,
    );
  }
}

// Queries with secrets as parameters go to pg directly, since TypeORM's CLI prints parameters.
async function rawClient(queryRunner: QueryRunner): Promise<Client> {
  return (await queryRunner.connect()) as Client;
}

// Stops when a ticket config is not a JSON object, so its fields cannot be split.
async function requireObjectConfigs(queryRunner: QueryRunner): Promise<void> {
  const rows = (await queryRunner.query(
    `SELECT id::text FROM "ticket_integration_config" WHERE jsonb_typeof("config") <> 'object' ORDER BY id`,
  )) as { id: string }[];
  if (rows.length > 0) {
    throw new Error(
      `The config of these ticket_integration_config rows is not a JSON object: ${rows.map((row) => row.id).join(", ")}. Nothing was changed. Correct or delete them, then run this job again.`,
    );
  }
}

// Encrypts integration tokens and ticket integration credentials, each bound to its row and field.
export class EncryptIntegrationSecrets1797033601300 implements MigrationInterface {
  name = "EncryptIntegrationSecrets1797033601300";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Each ALTER TABLE locks its table until the transaction ends, before any row is read.
    await queryRunner.query(
      `ALTER TABLE "integration" ADD "access_token_encrypted" jsonb, ADD "refresh_token_encrypted" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "ticket_integration_config" ADD "settings" jsonb, ADD "secrets" jsonb NOT NULL DEFAULT '{}'`,
    );
    await requireObjectConfigs(queryRunner);
    await queryRunner.query(
      `UPDATE "ticket_integration_config" SET "settings" = "config" - ${CREDENTIAL_FIELDS}`,
    );

    const plain = (await queryRunner.query(
      PLAIN_VALUES,
    )) as StoredValue<string>[];
    if (plain.length > 0) {
      await this.seal(queryRunner, plain, loadKey(plain.length, "encrypted"));
    }

    await queryRunner.query(
      `ALTER TABLE "integration" ALTER "access_token_encrypted" SET NOT NULL, DROP COLUMN "access_token", DROP COLUMN "refresh_token"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ticket_integration_config" ALTER "settings" SET NOT NULL, ALTER "secrets" DROP DEFAULT, DROP COLUMN "config"`,
    );
    // A dropped column's values stay in the table's file until it is rewritten, which CLUSTER does.
    for (const [table, primaryKey] of [
      ["integration", "PK_f348d4694945d9dc4c7049a178a"],
      ["ticket_integration_config", "PK_df1e1cb02821da14c1b4a90fce7"],
    ]) {
      await queryRunner.query(`CLUSTER "${table}" USING "${primaryKey}"`);
      await queryRunner.query(`ALTER TABLE "${table}" SET WITHOUT CLUSTER`);
    }
  }

  // Writes each value encrypted, then checks that all of them read back before the plain ones go.
  private async seal(
    queryRunner: QueryRunner,
    plain: StoredValue<string>[],
    cipher: SecretsCipher,
  ): Promise<void> {
    for (const at of plain) {
      const sealed = JSON.stringify(cipher.encrypt(at.value, context(at)));
      await queryRunner.query(
        at.table === "integration"
          ? `UPDATE "integration" SET "${at.field}_encrypted" = $1::jsonb WHERE "id" = $2`
          : `UPDATE "ticket_integration_config" SET "secrets" = "secrets" || jsonb_build_object($3::text, $1::jsonb) WHERE "id" = $2`,
        at.table === "integration"
          ? [sealed, at.id]
          : [sealed, at.id, at.field],
      );
    }

    const stored = (await queryRunner.query(
      SEALED_VALUES,
    )) as StoredValue<EncryptedSecret>[];
    const opened = new Map(
      stored.map((at) => [context(at), cipher.decrypt(at.value, context(at))]),
    );
    const lost = plain.find((at) => opened.get(context(at)) !== at.value);
    if (lost || opened.size !== plain.length) {
      throw new Error(
        `Encrypted integration secrets do not read back${lost ? ` (${context(lost)})` : ""}. Nothing was changed.`,
      );
    }
  }

  // Decrypts every value back into its plain column, so it needs the same key.
  public async down(queryRunner: QueryRunner): Promise<void> {
    // Each ALTER TABLE locks its table until the transaction ends, before any row is read.
    await queryRunner.query(
      `ALTER TABLE "integration" ADD "access_token" character varying(${PLAIN_LENGTH}), ADD "refresh_token" character varying(${PLAIN_LENGTH})`,
    );
    await queryRunner.query(
      `ALTER TABLE "ticket_integration_config" ADD "config" jsonb`,
    );
    await queryRunner.query(
      `UPDATE "ticket_integration_config" SET "config" = "settings"`,
    );

    const sealed = (await queryRunner.query(
      SEALED_VALUES,
    )) as StoredValue<EncryptedSecret>[];
    if (sealed.length > 0) {
      const cipher = loadKey(sealed.length, "decrypted");
      const client = await rawClient(queryRunner);
      for (const at of sealed) {
        const value = cipher.decrypt(at.value, context(at));
        // Checked here so that Postgres never reports, or logs, a token that does not fit.
        if (at.table === "integration" && [...value].length > PLAIN_LENGTH) {
          throw new Error(
            `The secret ${context(at)} is longer than ${PLAIN_LENGTH} characters, so it does not fit the old column. Nothing was changed. Replace it with a shorter one, then revert again.`,
          );
        }
        await client.query(
          at.table === "integration"
            ? `UPDATE "integration" SET "${at.field}" = $1 WHERE "id" = $2`
            : `UPDATE "ticket_integration_config" SET "config" = "config" || jsonb_build_object($3::text, $1::text) WHERE "id" = $2`,
          at.table === "integration"
            ? [value, at.id]
            : [value, at.id, at.field],
        );
      }
    }

    await queryRunner.query(
      `ALTER TABLE "integration" ALTER "access_token" SET NOT NULL, DROP COLUMN "access_token_encrypted", DROP COLUMN "refresh_token_encrypted"`,
    );
    await queryRunner.query(
      `ALTER TABLE "ticket_integration_config" ALTER "config" SET NOT NULL, DROP COLUMN "settings", DROP COLUMN "secrets"`,
    );
  }
}
