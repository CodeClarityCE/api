import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes } from "crypto";
import { Repository } from "typeorm";

import { ExternalTicketProvider } from "../ticket-external-link.entity";

import { OAuthTokenResponse } from "./integration-provider.interface";
import { OAuthState } from "./oauth-state.entity";
import { TicketIntegrationService } from "./ticket-integration.service";

// How long an admin has to come back from the provider.
const STATE_LIFETIME_MINUTES = 10;

// Frontend page each provider sends the admin back to.
const CALLBACK_PATHS: Partial<Record<ExternalTicketProvider, string>> = {
  [ExternalTicketProvider.CLICKUP]: "/tickets/integrations/clickup/callback",
};

// The state is 32 random bytes, so a plain SHA-256 is enough to store it.
function hashState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

/** Starts and finishes OAuth connections, each with its own one-time state. */
@Injectable()
export class OAuthFlowService {
  private readonly webHost: string;

  constructor(
    @InjectRepository(OAuthState, "codeclarity")
    private readonly states: Repository<OAuthState>,
    private readonly integrations: TicketIntegrationService,
    config: ConfigService,
  ) {
    this.webHost = config.getOrThrow<string>("WEB_HOST").replace(/\/+$/, "");
  }

  /** The only redirect URI this instance uses for the provider. */
  redirectUri(provider: ExternalTicketProvider): string {
    const path = CALLBACK_PATHS[provider];
    if (!path) {
      throw new BadRequestException(
        `Provider ${provider} does not support OAuth`,
      );
    }
    return `${this.webHost}${path}`;
  }

  /**
   * Returns the provider's authorization URL, the new state it carries and its redirect URI.
   * @throws {BadRequestException} when no OAuth app is set up
   */
  async start(
    provider: ExternalTicketProvider,
    organizationId: string,
    userId: string,
  ): Promise<{ url: string; state: string; redirect_uri: string }> {
    const redirectUri = this.redirectUri(provider);
    const state = randomBytes(32).toString("base64url");
    // Throws when no OAuth app is set up, before anything is stored.
    const url = this.integrations.getOAuthUrl(provider, redirectUri, state);

    await this.states
      .createQueryBuilder()
      .delete()
      .where("expires_on <= now()")
      .execute();
    await this.states
      .createQueryBuilder()
      .insert()
      .values({
        state_hash: hashState(state),
        provider,
        organizationId,
        userId,
        created_on: () => "now()",
        expires_on: () =>
          `now() + interval '${STATE_LIFETIME_MINUTES} minutes'`,
      })
      .execute();
    return { url, state, redirect_uri: redirectUri };
  }

  /**
   * Uses up the state, then exchanges the code for tokens.
   * @throws {BadRequestException} for a state this admin did not start here, already used or expired
   */
  async finish(
    provider: ExternalTicketProvider,
    organizationId: string,
    userId: string,
    code: string,
    state: string,
  ): Promise<OAuthTokenResponse> {
    const claimed = await this.states
      .createQueryBuilder()
      .delete()
      .from(OAuthState)
      .where("state_hash = :stateHash", { stateHash: hashState(state) })
      .andWhere("provider = :provider", { provider })
      .andWhere('"organizationId" = :organizationId', { organizationId })
      .andWhere('"userId" = :userId', { userId })
      .andWhere("expires_on > now()")
      .execute();
    if (!claimed.affected) {
      throw new BadRequestException(
        "This connection expired or was not started here. Connect again.",
      );
    }
    return this.integrations.exchangeOAuthCode(
      provider,
      code,
      this.redirectUri(provider),
    );
  }
}
