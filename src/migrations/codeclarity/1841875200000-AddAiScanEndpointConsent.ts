import { MigrationInterface, QueryRunner } from "typeorm";

// Consent for hosted endpoints (#519): consent history and the project opt-out.
export class AddAiScanEndpointConsent1841875200000 implements MigrationInterface {
  name = "AddAiScanEndpointConsent1841875200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "ai_scan_endpoint_consent" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "given_on" TIMESTAMP WITH TIME ZONE NOT NULL, "provider" character varying(20) NOT NULL, "model" character varying(200) NOT NULL, "base_url" character varying(500) NOT NULL, "text_version" integer NOT NULL, "text_hash" character varying(64) NOT NULL, "withdrawn_on" TIMESTAMP WITH TIME ZONE, "endpointId" uuid NOT NULL, "givenById" uuid, "withdrawnById" uuid, CONSTRAINT "PK_647319b2f00981f322bcaff909d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_854e363b23abf47413bd35e31e" ON "ai_scan_endpoint_consent" ("endpointId", "given_on")`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_endpoint_consent" ADD CONSTRAINT "FK_54ad6917a08dd4e635eab71d39d" FOREIGN KEY ("endpointId") REFERENCES "ai_scan_endpoint"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_endpoint_consent" ADD CONSTRAINT "FK_4c9e8a60dfa79bad3a19057c486" FOREIGN KEY ("givenById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_endpoint_consent" ADD CONSTRAINT "FK_3416056a1d38b55f8afcc5ad365" FOREIGN KEY ("withdrawnById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "project" ADD "allow_hosted_ai_scans" boolean NOT NULL DEFAULT true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "project" DROP COLUMN "allow_hosted_ai_scans"`,
    );
    await queryRunner.query(`DROP TABLE "ai_scan_endpoint_consent"`);
  }
}
