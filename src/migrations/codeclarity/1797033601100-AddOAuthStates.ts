import { MigrationInterface, QueryRunner } from "typeorm";

// One-time OAuth states, stored as hashes, so a provider's reply can be tied to the admin who started it.
export class AddOAuthStates1797033601100 implements MigrationInterface {
  name = "AddOAuthStates1797033601100";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."oauth_state_provider_enum" AS ENUM('CLICKUP', 'JIRA', 'LINEAR')`,
    );
    await queryRunner.query(
      `CREATE TABLE "oauth_state" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "state_hash" character(64) NOT NULL, "provider" "public"."oauth_state_provider_enum" NOT NULL, "organizationId" uuid NOT NULL, "userId" uuid NOT NULL, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "expires_on" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "UQ_04f6dbca2abba95609716df62ac" UNIQUE ("state_hash"), CONSTRAINT "PK_221ed9aa6fdfd98bb5817297b97" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a3270e41903a98426db5039813" ON "oauth_state" ("userId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "oauth_state" ADD CONSTRAINT "FK_77b9688a4eaeac928fed1c4eb35" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "oauth_state" ADD CONSTRAINT "FK_a3270e41903a98426db5039813e" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "oauth_state"`);
    await queryRunner.query(`DROP TYPE "public"."oauth_state_provider_enum"`);
  }
}
