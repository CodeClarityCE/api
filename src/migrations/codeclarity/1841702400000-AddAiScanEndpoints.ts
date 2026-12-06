import { MigrationInterface, QueryRunner } from "typeorm";

// Organization model endpoints for AI scans (#517); a scan points at the one it started on.
export class AddAiScanEndpoints1841702400000 implements MigrationInterface {
  name = "AddAiScanEndpoints1841702400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "ai_scan_endpoint" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(100) NOT NULL, "kind" character varying(20) NOT NULL, "model" character varying(200) NOT NULL, "base_url" character varying(500) NOT NULL, "context_length" integer, "max_concurrent_scans" integer NOT NULL DEFAULT '1', "status" character varying(20) NOT NULL DEFAULT 'unchecked', "status_error" character varying(500), "checked_at" TIMESTAMP WITH TIME ZONE, "removed" boolean NOT NULL DEFAULT false, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "organizationId" uuid NOT NULL, CONSTRAINT "PK_ai_scan_endpoint" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_abd88075a16c6c8720a20830b7" ON "ai_scan_endpoint" ("organizationId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_endpoint" ADD CONSTRAINT "FK_abd88075a16c6c8720a20830b72" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(`ALTER TABLE "ai_scan" ADD "endpointId" uuid`);
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD CONSTRAINT "FK_ee9e311c1039011c16d25907d53" FOREIGN KEY ("endpointId") REFERENCES "ai_scan_endpoint"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai_scan" DROP CONSTRAINT "FK_ee9e311c1039011c16d25907d53"`,
    );
    await queryRunner.query(`ALTER TABLE "ai_scan" DROP COLUMN "endpointId"`);
    await queryRunner.query(`DROP TABLE "ai_scan_endpoint"`);
  }
}
