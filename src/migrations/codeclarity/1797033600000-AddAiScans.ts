import { MigrationInterface, QueryRunner } from "typeorm";

// AI scans (#505): the scan row the AI scan service runs, and its slices, hypotheses, findings and checkpoints.
export class AddAiScans1797033600000 implements MigrationInterface {
  name = "AddAiScans1797033600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "ai_scan_checkpoint" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "seq" integer NOT NULL, "kind" character varying(20) NOT NULL, "status" character varying(20) NOT NULL, "view" jsonb NOT NULL, "decision" jsonb, "answered_on" TIMESTAMP WITH TIME ZONE, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "scanId" uuid NOT NULL, "answeredById" uuid, CONSTRAINT "UQ_6d82f8884ed3a6b9cce39a9e957" UNIQUE ("scanId", "seq"), CONSTRAINT "PK_09df72b1f7fc5b28423ee75c55d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "ai_scan_finding" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "key" character varying(20) NOT NULL, "summary" character varying(120), "cwe" character varying(20), "severity" character varying(10), "confidence" character varying(10), "file" character varying(1000), "line" integer, "verdict" character varying(20), "detail" jsonb, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "scanId" uuid NOT NULL, "hypothesisId" uuid, "mergedIntoId" uuid, CONSTRAINT "UQ_74a2dfa8d4e5777a1031f6225b8" UNIQUE ("scanId", "key"), CONSTRAINT "PK_d250f99207b6ccdf922db98b6b3" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "ai_scan_hypothesis" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "key" character varying(20) NOT NULL, "focus" character varying(40) NOT NULL, "summary" character varying(120), "likelihood" real, "severity" character varying(10), "overlap" jsonb NOT NULL DEFAULT '[]', "status" character varying(20) NOT NULL, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "scanId" uuid NOT NULL, "sliceId" uuid NOT NULL, CONSTRAINT "UQ_50bf81648e8e460f07aecea6fc1" UNIQUE ("scanId", "key"), CONSTRAINT "PK_0b24b21e76a2d871ec1082777f7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "ai_scan_slice" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "key" character varying(20) NOT NULL, "kind" character varying(10) NOT NULL, "title" character varying(200) NOT NULL, "summary" character varying(120), "exposure" character varying(20), "entry_points" jsonb NOT NULL DEFAULT '[]', "rank" integer, "kept" boolean NOT NULL DEFAULT true, "kept_reason" text, "source" character varying(10) NOT NULL, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "scanId" uuid NOT NULL, CONSTRAINT "UQ_0dab73b3c24ed16423a7d531f24" UNIQUE ("scanId", "key"), CONSTRAINT "PK_7a1e9af37a7f69240121a6ad73b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "ai_scan" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "mode" character varying(20) NOT NULL, "status" character varying(30) NOT NULL, "stage" character varying(30), "step_seq" integer NOT NULL DEFAULT '0', "next_step" jsonb, "stop_requested" boolean NOT NULL DEFAULT false, "endpoint" jsonb, "source_commit" character varying(64), "source_sha256" character(64), "progress" jsonb, "failure_reason" character varying(500), "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "started_on" TIMESTAMP WITH TIME ZONE, "ended_on" TIMESTAMP WITH TIME ZONE, "heartbeat_at" TIMESTAMP WITH TIME ZONE, "organizationId" uuid NOT NULL, "projectId" uuid NOT NULL, "analysisId" uuid, "createdById" uuid, CONSTRAINT "PK_5f1c8ea02f28f73c5f4a489a77c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c3a619c65658c2c8b54b3f01da" ON "ai_scan" ("status", "created_on")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ad3d492347891ef6af3dd88482" ON "ai_scan" ("projectId")`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_checkpoint" ADD CONSTRAINT "FK_6bb8e6979c327ae429d9d2939c5" FOREIGN KEY ("scanId") REFERENCES "ai_scan"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_checkpoint" ADD CONSTRAINT "FK_3bd24467012f9635dce6150a356" FOREIGN KEY ("answeredById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD CONSTRAINT "FK_04213e33e6dc029d940d3b144a4" FOREIGN KEY ("scanId") REFERENCES "ai_scan"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD CONSTRAINT "FK_7976c5ecb0d8610132f614f8113" FOREIGN KEY ("hypothesisId") REFERENCES "ai_scan_hypothesis"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_finding" ADD CONSTRAINT "FK_8df746ccc2b0af3a06670219371" FOREIGN KEY ("mergedIntoId") REFERENCES "ai_scan_finding"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" ADD CONSTRAINT "FK_26f60c6e5400950d367c0087a06" FOREIGN KEY ("scanId") REFERENCES "ai_scan"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_hypothesis" ADD CONSTRAINT "FK_0f01271888af8c08b13d4a66f22" FOREIGN KEY ("sliceId") REFERENCES "ai_scan_slice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan_slice" ADD CONSTRAINT "FK_124f0346a428db30026ab34db84" FOREIGN KEY ("scanId") REFERENCES "ai_scan"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD CONSTRAINT "FK_c063974d6d5bd318ea8efe748ec" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD CONSTRAINT "FK_ad3d492347891ef6af3dd884825" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD CONSTRAINT "FK_ebd56e77a336e4294029e3b064b" FOREIGN KEY ("analysisId") REFERENCES "analysis"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai_scan" ADD CONSTRAINT "FK_c82a8c56c535b5496e16611e4e5" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "ai_scan_checkpoint"`);
    await queryRunner.query(`DROP TABLE "ai_scan_finding"`);
    await queryRunner.query(`DROP TABLE "ai_scan_hypothesis"`);
    await queryRunner.query(`DROP TABLE "ai_scan_slice"`);
    await queryRunner.query(`DROP TABLE "ai_scan"`);
  }
}
