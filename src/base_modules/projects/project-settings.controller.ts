import { Body, Controller, Param, Patch } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiAuthentication } from "src/decorators/ApiAuthDecorator";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocNoDataResponseDecorator } from "src/decorators/NoDataResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { NoDataResponse } from "src/types/apiResponses.types";
import {
  EntityNotFound,
  InternalError,
  NotAuthenticated,
  NotAuthorized,
} from "src/types/error.types";

import { ProjectSettingsUpdateBody } from "./project-settings";
import { ProjectSettingsService } from "./project-settings.service";

@ApiAuthentication()
@Controller("org/:org_id/projects")
export class ProjectSettingsController {
  constructor(private readonly settings: ProjectSettingsService) {}

  @ApiTags("Projects")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Patch(":project_id/settings")
  async update(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("project_id") projectId: string,
    @Body() body: ProjectSettingsUpdateBody,
  ): Promise<NoDataResponse> {
    await this.settings.update(orgId, projectId, body, user);
    return {};
  }
}
