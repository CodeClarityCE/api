import { applyDecorators } from "@nestjs/common";
import { ApiBearerAuth, ApiSecurity } from "@nestjs/swagger";

import type { DocDecorator } from "src/decorators/DocDecorator";

/** Documents the two ways in: a web sign-in's cookie with the CSRF header, or an Organization token. */
export function ApiAuthentication(): DocDecorator {
  return applyDecorators(
    ApiSecurity({ cookie: [], "csrf-header": [] }),
    ApiBearerAuth(),
  );
}
