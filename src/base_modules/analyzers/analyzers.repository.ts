import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";

import { Analyzer } from "src/base_modules/analyzers/analyzer.entity";
import { EntityNotFound, NotAuthorized } from "src/types/error.types";
import { TypedPaginatedData } from "src/types/pagination.types";
import { paginatedData } from "src/utils/pagination";

import type { LanguageConfig } from "./analyzer-languages";
import { AnalyzerDoesNotExist } from "./analyzers.errors";

/**
 * Service that handles the database operations related to Analyzers.
 */
@Injectable()
export class AnalyzersRepository {
  constructor(
    @InjectRepository(Analyzer, "codeclarity")
    private analyzerRepository: Repository<Analyzer>,
  ) {}

  /**
   * Finds an Analyzer by its ID and returns it.
   * Throws an AnalyzerDoesNotExist error if no Analyzer is found with the given ID.
   *
   * @param analyzerId - The ID of the Analyzer to find.
   * @returns A promise that resolves to the found Analyzer.
   */
  async getAnalyzerById(analyzerId: string): Promise<Analyzer> {
    const analyzer = await this.analyzerRepository.findOneBy({
      id: analyzerId,
    });

    if (!analyzer) {
      throw new AnalyzerDoesNotExist();
    }
    return analyzer;
  }

  /**
   * Saves an Analyzer to the database.
   *
   * @param analyzer - The Analyzer to save.
   * @returns A promise that resolves to the saved Analyzer.
   */
  async saveAnalyzer(analyzer: Analyzer): Promise<Analyzer> {
    return this.analyzerRepository.save(analyzer);
  }

  /** Saves only the languages of an analyzer, leaving its other columns as stored. */
  async saveLanguages(
    analyzerId: string,
    languages: {
      supported_languages: string[];
      language_config: LanguageConfig;
    },
  ): Promise<void> {
    await this.analyzerRepository.update(
      { id: analyzerId },
      {
        supported_languages: languages.supported_languages,
        language_config: languages.language_config,
      },
    );
  }

  /**
   * Deletes an Analyzer from the database by its ID.
   *
   * @param analyzerId - The ID of the Analyzer to delete.
   */
  /** Whether any analysis was run with this analyzer. */
  async hasAnalyses(analyzerId: string): Promise<boolean> {
    return this.analyzerRepository
      .createQueryBuilder("analyzer")
      .innerJoin("analyzer.analyses", "analysis")
      .where("analyzer.id = :analyzerId", { analyzerId })
      .getExists();
  }

  async deleteAnalyzer(analyzerId: string): Promise<void> {
    await this.analyzerRepository.delete(analyzerId);
  }

  /**
   * Checks whether an Organization may read and run an Analyzer: its own or a global one.
   * Throws a NotAuthorized error if the Analyzer does not belong to the Organization.
   *
   * @param analyzerId - The ID of the Analyzer.
   * @param orgId - The ID of the Organization.
   */
  async doesAnalyzerBelongToOrg(
    analyzerId: string,
    orgId: string,
  ): Promise<void> {
    // Check if analyzer is global
    let analyzer = await this.analyzerRepository.findOne({
      where: {
        global: true,
        id: analyzerId,
      },
    });
    if (analyzer) {
      return;
    }

    // Else check if it belongs to organization
    analyzer = await this.analyzerRepository.findOne({
      relations: {
        organization: true,
      },
      where: { id: analyzerId, organization: { id: orgId } },
    });
    if (!analyzer) {
      throw new NotAuthorized();
    }
  }

  /**
   * Checks that an Organization owns an Analyzer, so it may change or delete it.
   * Throws a NotAuthorized error for a global Analyzer or another Organization's.
   *
   * @param analyzerId - The ID of the Analyzer.
   * @param orgId - The ID of the Organization.
   */
  async assertOwnedByOrg(analyzerId: string, orgId: string): Promise<void> {
    const owned = await this.analyzerRepository.existsBy({
      id: analyzerId,
      global: false,
      organization: { id: orgId },
    });
    if (!owned) {
      throw new NotAuthorized();
    }
  }

  /**
   * Finds an Analyzer by its name and Organization ID.
   * Throws an error if no Analyzer is found with the given name and Organization ID.
   *
   * @param name - The name of the Analyzer.
   * @param orgId - The ID of the Organization.
   * @returns A promise that resolves to the found Analyzer.
   */
  async getByNameAndOrganization(
    name: string,
    orgId: string,
  ): Promise<Analyzer> {
    const analyzer = await this.findByNameAndOrganization(name, orgId);
    if (!analyzer) {
      throw new EntityNotFound();
    }
    return analyzer;
  }

  /** The org's (or a global) analyzer of that name, null if there is none. */
  async findByNameAndOrganization(
    name: string,
    orgId: string,
  ): Promise<Analyzer | null> {
    return this.analyzerRepository
      .createQueryBuilder("analyzer")
      .leftJoinAndSelect("analyzer.organization", "organization")
      .where("(organization.id = :orgId or analyzer.global = true)", { orgId })
      .andWhere("analyzer.name = :name", { name })
      .getOne();
  }

  /**
   * Fetches a paginated list of Analyzers for a given Organization ID.
   *
   * @param orgId - The ID of the Organization.
   * @param currentPage - The current page number (for pagination).
   * @param entriesPerPage - The number of entries per page (for pagination).
   * @returns A promise that resolves to a paginated list of Analyzers.
   */
  async getManyAnalyzers(
    orgId: string,
    currentPage: number,
    entriesPerPage: number,
  ): Promise<TypedPaginatedData<Analyzer>> {
    const analyzersQueryBuilder = this.analyzerRepository
      .createQueryBuilder("analyzer")
      .leftJoinAndSelect("analyzer.organization", "organization")
      .where("organization.id = :orgId", { orgId })
      .orWhere("analyzer.global = true")
      .orderBy("analyzer.name", "ASC")
      .addOrderBy("analyzer.id", "ASC");

    const fullCount = await analyzersQueryBuilder.getCount();

    const analyzers = await analyzersQueryBuilder
      .skip(currentPage * entriesPerPage)
      .take(entriesPerPage)
      .getMany();

    return paginatedData(analyzers, fullCount, { currentPage, entriesPerPage });
  }
}
