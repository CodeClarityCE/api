import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { assertNotFromAnotherSite } from "../session-cookies";

/** Refuses a request whose browser says another site's page sent it (ADR 0025). */
@Injectable()
export class CrossSiteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    assertNotFromAnotherSite(
      context.switchToHttp().getRequest<FastifyRequest>().headers,
    );
    return true;
  }
}
