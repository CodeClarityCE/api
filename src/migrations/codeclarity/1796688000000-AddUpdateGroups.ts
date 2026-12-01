import { MigrationInterface, QueryRunner } from "typeorm";

// Update groups, owned by the organization; holds on a group go with it and keep one held version per member.
export class AddUpdateGroups1796688000000 implements MigrationInterface {
  name = "AddUpdateGroups1796688000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "update_group" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "name" character varying(100) NOT NULL, "patterns" text array NOT NULL, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_on" TIMESTAMP WITH TIME ZONE NOT NULL, "organizationId" uuid NOT NULL, "createdById" uuid, CONSTRAINT "PK_c0bbb3740169f4b033e0edec147" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_e6b16cc24bc4b4143bb5ab8af8" ON "update_group" ("organizationId", "name") `,
    );
    await queryRunner.query(
      `ALTER TABLE "update_group" ADD CONSTRAINT "FK_8d682b96027a28dbcdd38904121" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_group" ADD CONSTRAINT "FK_0b99ebfa210e92e889d45df7415" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    // Group holds whose group no longer exists cannot be kept.
    await queryRunner.query(
      `DELETE FROM "update_hold" WHERE "updateGroupId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ADD "held_versions" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ALTER COLUMN "held_version" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ADD CONSTRAINT "CHK_update_hold_versions" CHECK (("held_version" IS NOT NULL) = ("package_name" IS NOT NULL) AND ("held_versions" IS NOT NULL) = ("updateGroupId" IS NOT NULL))`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ADD CONSTRAINT "FK_7139469ca727ba55b1306a008af" FOREIGN KEY ("updateGroupId") REFERENCES "update_group"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "update_hold" DROP CONSTRAINT "FK_7139469ca727ba55b1306a008af"`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" DROP CONSTRAINT "CHK_update_hold_versions"`,
    );
    await queryRunner.query(
      `DELETE FROM "update_hold" WHERE "updateGroupId" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ALTER COLUMN "held_version" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" DROP COLUMN "held_versions"`,
    );
    await queryRunner.query(`DROP TABLE "update_group"`);
  }
}
