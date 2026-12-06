import { MigrationInterface, QueryRunner } from "typeorm";

// Anthropic endpoints (#518): encrypted key, price table and cost cap; scans keep their running cost.
export class AddAnthropicAiScanEndpoints1841788800000 implements MigrationInterface {
  name = "AddAnthropicAiScanEndpoints1841788800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan_endpoint" ADD "price_table" jsonb, ADD "max_cost_per_scan_usd" double precision, ADD "key_ciphertext" text, ADD "key_nonce" character varying(32), ADD "key_id" character varying(32), ADD "key_last4" character varying(4)`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD "cost_usd" double precision NOT NULL DEFAULT '0'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "cost_usd"`);
    await queryRunner.query(
      `ALTER TABLE "ai_scan_endpoint" DROP COLUMN "key_last4", DROP COLUMN "key_id", DROP COLUMN "key_nonce", DROP COLUMN "key_ciphertext", DROP COLUMN "max_cost_per_scan_usd", DROP COLUMN "price_table"`,
    );
  }
}
