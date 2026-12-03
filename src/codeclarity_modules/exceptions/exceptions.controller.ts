import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { ApiErrorDecorator } from "src/decorators/ApiException";
import { APIDocCreatedResponseDecorator } from "src/decorators/CrudResponse";
import { APIDocNoDataResponseDecorator } from "src/decorators/NoDataResponse";
import { APIDocTypedPaginatedResponseDecorator } from "src/decorators/TypedPaginatedResponse";
import { AuthUser } from "src/decorators/UserDecorator";
import { CreatedResponse, NoDataResponse } from "src/types/apiResponses.types";
import {
  EntityNotFound,
  InternalError,
  NotAuthenticated,
  NotAuthorized,
  ValidationFailed,
} from "src/types/error.types";
import type { TypedPaginatedData } from "src/types/pagination.types";

import {
  CreateExceptionBody,
  EditExceptionBody,
  ExceptionsQuery,
  ExceptionView,
} from "./exception.types";
import { ExceptionAlreadyExists, ExceptionEnded } from "./exceptions.errors";
import { ExceptionsService } from "./exceptions.service";

@Controller("/org/:org_id/exceptions")
export class ExceptionsController {
  constructor(private readonly service: ExceptionsService) {}

  @ApiTags("Exceptions")
  @APIDocCreatedResponseDecorator()
  @ApiErrorDecorator({ statusCode: 400, errors: [ValidationFailed] })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 409, errors: [ExceptionAlreadyExists] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Post()
  async create(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Body() body: CreateExceptionBody,
  ): Promise<CreatedResponse> {
    return { id: await this.service.create(orgId, user, body) };
  }

  @ApiTags("Exceptions")
  @APIDocTypedPaginatedResponseDecorator(ExceptionView)
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Get()
  async list(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Query() query: ExceptionsQuery,
  ): Promise<TypedPaginatedData<ExceptionView>> {
    return this.service.list(orgId, user, query);
  }

  @ApiTags("Exceptions")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 400, errors: [ValidationFailed] })
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 409, errors: [ExceptionEnded] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @Patch(":exception_id")
  async edit(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("exception_id", new ParseUUIDPipe()) exceptionId: string,
    @Body() body: EditExceptionBody,
  ): Promise<NoDataResponse> {
    await this.service.edit(orgId, exceptionId, user, body);
    return {};
  }

  @ApiTags("Exceptions")
  @APIDocNoDataResponseDecorator()
  @ApiErrorDecorator({ statusCode: 401, errors: [NotAuthenticated] })
  @ApiErrorDecorator({ statusCode: 403, errors: [NotAuthorized] })
  @ApiErrorDecorator({ statusCode: 404, errors: [EntityNotFound] })
  @ApiErrorDecorator({ statusCode: 409, errors: [ExceptionEnded] })
  @ApiErrorDecorator({ statusCode: 500, errors: [InternalError] })
  @HttpCode(200)
  @Post(":exception_id/revoke")
  async revoke(
    @AuthUser() user: AuthenticatedUser,
    @Param("org_id") orgId: string,
    @Param("exception_id", new ParseUUIDPipe()) exceptionId: string,
  ): Promise<NoDataResponse> {
    await this.service.revoke(orgId, exceptionId, user);
    return {};
  }
}
