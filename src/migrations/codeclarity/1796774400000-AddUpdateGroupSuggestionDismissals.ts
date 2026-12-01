import { MigrationInterface, QueryRunner } from "typeorm";

// Update group suggestions an organization's admins dismissed, owned by the organization.
export class AddUpdateGroupSuggestionDismissals1796774400000 implements MigrationInterface {
  name = "AddUpdateGroupSuggestionDismissals1796774400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "update_group_suggestion_dismissal" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "suggestion_key" character varying(300) NOT NULL, "dismissed_on" TIMESTAMP WITH TIME ZONE NOT NULL, "organizationId" uuid NOT NULL, "dismissedById" uuid, CONSTRAINT "PK_18c83a7623232f66fe15ddaee13" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_707661e2786a10b639924f72a5" ON "update_group_suggestion_dismissal" ("organizationId", "suggestion_key") `,
    );
    await queryRunner.query(
      `ALTER TABLE "update_group_suggestion_dismissal" ADD CONSTRAINT "FK_fd96e630349cbce6451fe408871" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_group_suggestion_dismissal" ADD CONSTRAINT "FK_b107d55e5766ce84de5180b18b9" FOREIGN KEY ("dismissedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "update_group_suggestion_dismissal"`);
  }
}
