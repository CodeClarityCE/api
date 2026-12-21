import { MigrationInterface, QueryRunner } from "typeorm";

// Baseline foreign keys to "user" that had no delete rule, so no account with history could be deleted.
// Rows the user owns go with them; rows they only authored keep a null author, as in newer tables.
const RULES: [
  table: string,
  constraint: string,
  column: string,
  // ON DELETE rule, then ON UPDATE when it is not NO ACTION
  rule: string,
][] = [
  ["analysis", "FK_09f02cb54cca89e00638a376935", "createdById", "SET NULL"],
  ["analyzer", "FK_494071d44abce6125c0c476c32d", "createdById", "SET NULL"],
  ["email", "FK_13e97b4a1d6074fd75ea1bb844e", "userId", "CASCADE"],
  ["file", "FK_619041430199c7248662341ec8e", "addedById", "SET NULL"],
  ["integration", "FK_f470dfd06183e7bfa12e4ed7d51", "ownerId", "SET NULL"],
  ["invitation", "FK_05191060fae5b5485327709be7f", "userId", "CASCADE"],
  ["organization", "FK_acdbd1e490930af04b4ff569ca9", "createdById", "SET NULL"],
  [
    "organization_invited_user",
    "FK_2a0d0829656d6a4ccc9e79c0485",
    "userId",
    "CASCADE",
  ],
  [
    "organization_memberships",
    "FK_03b536604ff6c6676b51b74b1c9",
    "userId",
    "CASCADE",
  ],
  [
    "organization_owners_user",
    "FK_88b667e5dae95396b7204367e80",
    "userId",
    // A join table, which TypeORM also cascades on update
    "CASCADE ON UPDATE CASCADE",
  ],
  ["policy", "FK_e2a559dc71c48a5f3514b2e91c3", "createdById", "SET NULL"],
  ["project", "FK_05503c29fac80fff9fa5bd7726b", "addedById", "SET NULL"],
  ["ticket", "FK_cdd21a6b9c9d8ccb0de1c695e7e", "createdById", "SET NULL"],
  ["ticket", "FK_fc73d71fe3965e8bf6ff9560c10", "assignedToId", "SET NULL"],
  [
    "ticket_event",
    "FK_63b99393e8d51af6fc09be4a676",
    "performedById",
    "SET NULL",
  ],
];

export class UserDeleteRules1797033601600 implements MigrationInterface {
  name = "UserDeleteRules1797033601600";

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [table, constraint, column, rule] of RULES) {
      await this.replace(queryRunner, table, constraint, column, rule);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const [table, constraint, column] of RULES) {
      await this.replace(queryRunner, table, constraint, column, "NO ACTION");
    }
  }

  private async replace(
    queryRunner: QueryRunner,
    table: string,
    constraint: string,
    column: string,
    rule: string,
  ): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "${table}" DROP CONSTRAINT "${constraint}"`,
    );
    const clause = rule.includes("ON UPDATE")
      ? rule
      : `${rule} ON UPDATE NO ACTION`;
    await queryRunner.query(
      `ALTER TABLE "${table}" ADD CONSTRAINT "${constraint}" FOREIGN KEY ("${column}") REFERENCES "user"("id") ON DELETE ${clause}`,
    );
  }
}
