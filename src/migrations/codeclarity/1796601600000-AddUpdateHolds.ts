import { MigrationInterface, QueryRunner } from "typeorm";

// Holds on available updates (ADR 0026), owned by the organization; update groups add their foreign key later.
export class AddUpdateHolds1796601600000 implements MigrationInterface {
  name = "AddUpdateHolds1796601600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "update_hold" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "package_name" character varying(200), "ecosystem" character varying(20), "updateGroupId" uuid, "held_version" character varying(100) NOT NULL, "bound_kind" character varying(10) NOT NULL, "bound_date" TIMESTAMP WITH TIME ZONE, "reason" text NOT NULL, "external_url" text, "created_on" TIMESTAMP WITH TIME ZONE NOT NULL, "organizationId" uuid NOT NULL, "projectId" uuid, "createdById" uuid, CONSTRAINT "CHK_update_hold_bound_date" CHECK (("bound_kind" = 'date') = ("bound_date" IS NOT NULL)), CONSTRAINT "CHK_update_hold_target" CHECK (("package_name" IS NOT NULL AND "ecosystem" IS NOT NULL) <> ("updateGroupId" IS NOT NULL)), CONSTRAINT "PK_3f78f1fc8003b9c9c797508e77f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_2330897c5808b8145e7e4f10e6" ON "update_hold" ("organizationId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ADD CONSTRAINT "FK_2330897c5808b8145e7e4f10e63" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ADD CONSTRAINT "FK_31497b56af233c11ae694265f74" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "update_hold" ADD CONSTRAINT "FK_2c1af7a3123387e1530411c0671" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "update_hold"`);
  }
}
